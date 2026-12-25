import { type Doc, formatDate, type LayoutProps, ShowMore } from "@contentflurry/theme-sdk";

/** What a list needs to know about each post. `summary` is the start of its text, so the text stays out. */
const fields = {
  title: true,
  name: true,
  publishedAt: true,
  excerpt: true,
  cover: true,
  summary: true,
};

/** Each post's cover comes along as a picture, in place of its id. */
const along = { cover: true } as const;

/** How to find posts for a list: a page and one more to see whether there are more. */
export type Find = (options: {
  limit: number;
  fields: typeof fields;
  with: typeof along;
}) => PromiseLike<Doc[]>;

type Page = Pick<LayoutProps, "options">;

/** For a list of any kind, where not every kind has a cover: each one's cover, when it has one. */
export const anyKind =
  (
    { content }: Pick<LayoutProps, "content">,
    find: (how: { limit: number; fields: typeof fields }) => PromiseLike<Doc[]>,
  ): Find =>
  async ({ limit }) => {
    const items = await find({ limit, fields });
    for (const item of items)
      if (typeof item.cover === "string") item.cover = await content.media.get(item.cover);
    return items;
  };

function PostCard({ post, id, options }: Page & { post: Doc; id: string }) {
  const excerpt = post.excerpt || post.summary;
  const cover = options.showPictures !== false ? post.cover : null;
  return (
    <article class="card" id={id}>
      {post.publishedAt ? (
        <time datetime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
      ) : null}
      <div class="card-words">
        <h2>
          <a href={post.url ?? "#"}>{post.title ?? post.name}</a>
        </h2>
        {excerpt ? <p class="summary">{excerpt}</p> : null}
      </div>
      {/* The title says what it is, so the picture needs no words of its own. */}
      {cover ? (
        <img
          src={cover.url}
          alt=""
          srcset={cover.srcset || undefined}
          sizes={cover.srcset ? "7rem" : undefined}
          loading="lazy"
        />
      ) : null}
    </article>
  );
}

/** Posts past the first few wait behind "Show more". */
export function PostList({ find, options }: Page & { find: Find }) {
  const step = typeof options.perPage === "number" ? options.perPage : 10;
  return (
    <ShowMore name="posts" step={step} items={(limit) => find({ limit, fields, with: along })}>
      {(post, id) => <PostCard key={post.id} id={id} post={post} options={options} />}
    </ShowMore>
  );
}
