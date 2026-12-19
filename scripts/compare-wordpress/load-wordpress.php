<?php
// Loads the seed export into WordPress, for the speed comparison. It does what the WordPress
// Importer plugin does for posts, pages, categories, tags and comments, without downloading it.
//
//   wp eval-file load-wordpress.php /seed/seed.xml

// The same addresses as in the file, such as /category/<nicename>/.
function seed_term($term, $taxonomy) {
	$slug = (string) $term['nicename'];
	$found = term_exists($slug, $taxonomy);
	$found = $found ?: wp_insert_term((string) $term, $taxonomy, ['slug' => $slug]);
	return (int) $found['term_id'];
}

$xml = simplexml_load_file($args[0], 'SimpleXMLElement', LIBXML_NOCDATA);
$ns = $xml->getNamespaces(true);
wp_defer_term_counting(true);
wp_defer_comment_counting(true);

$posts = 0;
$comments = 0;
foreach ($xml->channel->item as $item) {
	$wp = $item->children($ns['wp']);
	$id = wp_insert_post([
		'post_title' => (string) $item->title,
		'post_name' => (string) $wp->post_name,
		'post_content' => (string) $item->children($ns['content'])->encoded,
		'post_status' => 'publish',
		'post_type' => (string) $wp->post_type,
		'post_date' => (string) $wp->post_date,
		'post_date_gmt' => (string) $wp->post_date_gmt,
		'post_author' => 1,
		'comment_status' => 'open',
	], true);
	if (is_wp_error($id)) {
		WP_CLI::error($id->get_error_message());
	}
	$posts++;

	$categories = [];
	$tags = [];
	foreach ($item->category as $term) {
		if ((string) $term['domain'] === 'category') {
			$categories[] = seed_term($term, 'category');
		} else {
			$tags[] = seed_term($term, 'post_tag');
		}
	}
	if ($categories) {
		wp_set_post_categories($id, $categories);
	}
	if ($tags) {
		wp_set_post_terms($id, $tags, 'post_tag');
	}

	// Replies point at the old comment ids, so keep a map to the new ones.
	$ids = [];
	foreach ($wp->comment as $comment) {
		$c = $comment->children($ns['wp']);
		$parent = (int) $c->comment_parent;
		$ids[(int) $c->comment_id] = wp_insert_comment([
			'comment_post_ID' => $id,
			'comment_author' => (string) $c->comment_author,
			'comment_author_email' => (string) $c->comment_author_email,
			'comment_content' => (string) $c->comment_content,
			'comment_date' => (string) $c->comment_date,
			'comment_date_gmt' => (string) $c->comment_date_gmt,
			'comment_approved' => 1,
			'comment_parent' => $parent ? ($ids[$parent] ?? 0) : 0,
		]);
		$comments++;
	}
}

wp_defer_term_counting(false);
wp_defer_comment_counting(false);
WP_CLI::success("Loaded $posts posts and pages and $comments comments.");
