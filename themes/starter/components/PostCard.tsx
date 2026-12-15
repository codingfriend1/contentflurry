import { type DocData, formatDate, plainText } from "@contentflurry/theme-sdk";

export function PostCard({ post }: { post: DocData }) {
  const excerpt = post.data.excerpt ? String(post.data.excerpt) : plainText(post.data.body, 220);
  return (
    <article class="card">
      <h2>
        <a href={post.url ?? "#"}>{String(post.data.title)}</a>
      </h2>
      {post.data.publishedAt ? (
        <time datetime={String(post.data.publishedAt)}>{formatDate(post.data.publishedAt)}</time>
      ) : null}
      {excerpt ? <p class="summary">{excerpt}</p> : null}
    </article>
  );
}
