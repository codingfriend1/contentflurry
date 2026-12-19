import { definePlugin, f, type Insights } from "@contentflurry/plugin-sdk";

// A heart, a thumbs up or stars under what's written. It's an example of a widget that answers: its
// form changes the widget itself, and the site counts without knowing who pressed.

const kinds = {
  heart: {
    vote: "hearts",
    signs: ["♡", "♥"],
    ask: "Give this a heart",
    one: "heart",
    many: "hearts",
  },
  like: { vote: "likes", signs: ["👍", "👍"], ask: "Like this", one: "like", many: "likes" },
} as const;
const stars = ["1", "2", "3", "4", "5"];

type Kind = keyof typeof kinds | "stars";
interface Given {
  total: number;
  /** How many gave each number of stars. */
  by: Record<string, number>;
}
const givenOf = (kind: Kind, { votes, polls }: Insights): Given => {
  if (kind !== "stars") return { total: votes[kinds[kind].vote] ?? 0, by: {} };
  const by = polls.stars ?? {};
  return { total: Object.values(by).reduce((sum, n) => sum + n, 0), by };
};
const average = ({ total, by }: Given) =>
  total ? stars.reduce((sum, n) => sum + Number(n) * (by[n] ?? 0), 0) / total : 0;

/** “12 hearts”, or “4.3 of 5, from 12 ratings”. */
const said = (
  { kind, one, many }: { kind: Kind; one?: string; many?: string },
  given: Given,
): string => {
  const { total } = given;
  const usual = kind === "stars" ? { one: "rating", many: "ratings" } : kinds[kind];
  const count = `${total} ${total === 1 ? one || usual.one : many || usual.many}`;
  return kind === "stars" ? `${average(given).toFixed(1)} of 5, from ${count}` : count;
};

export default definePlugin({
  name: "reactions",
  version: "1.3.0",
  description: "Lets visitors give a heart, a thumbs up or stars to what you write.",
  votes: { hearts: {}, likes: {} },
  polls: { stars: { choices: stars, likes: ["4", "5"] } },
  settings: {
    kind: f.choice(
      { heart: "A heart", like: "A thumbs up", stars: "One to five stars" },
      { label: "What visitors give", default: "heart" },
    ),
    where: f.choice(
      { post: "Only posts", items: "Posts and your own content types", all: "Pages too" },
      { label: "What they can give it to", default: "items" },
    ),
    members: f.boolean({ label: "Only members can", default: false }),
    count: f.boolean({ label: "Show visitors how many there are", default: true }),
    ask: f.text({
      label: "What pressing it says",
      help: "Such as “Say thanks”, beside the heart or thumbs up. Leave it empty for the sign alone.",
      maxLength: 60,
    }),
    one: f.text({
      label: "Words after the number 1",
      help: "Such as “person found this useful”. Leave it empty for “heart”, “like” or “rating”.",
      maxLength: 60,
    }),
    many: f.text({
      label: "Words after any other number",
      help: "Such as “people found this useful”.",
      maxLength: 60,
    }),
  },
  widgets: {
    ask: {
      label: "Hearts, likes or stars",
      areas: ["article.end", "article.start", "content"],
      answers: true,
      render: async ({ doc, user, options, insights, actions }) => {
        if (!doc || (doc.type === "pages" && options.where !== "all")) return null;
        if (doc.type !== "posts" && options.where === "post") return null;
        const { kind } = options;
        const now = givenOf(kind, await insights.get(doc.id));
        const mine =
          kind === "stars"
            ? await user.polled(doc.id)
            : (await user.voted(doc.id, kinds[kind].vote)) && "yes";
        const closed = options.members && !user.isSignedIn;
        const count = options.count && now.total > 0 && (
          <p class="cf-count">{said(options, now)}</p>
        );
        if (closed && !count) return null;

        const button = (
          value: string,
          pressed: boolean,
          label: string,
          sign: string,
          words = "",
        ) => (
          <button
            key={value}
            type="submit"
            id={`cf-give-${value}`}
            name="value"
            value={value}
            class={pressed ? "cf-on" : ""}
            aria-pressed={mine === value}
            aria-label={label}
            title={label}
          >
            {sign}
            {words && <small> {words}</small>}
          </button>
        );
        return (
          <section class={`cf-reactions cf-${kind}`} aria-label="Reactions">
            {!closed && (
              <form action={actions.give} method="post">
                {kind === "stars"
                  ? stars.map((n) =>
                      button(
                        n,
                        Number(n) <= Number(mine),
                        n === "1" ? "1 star" : `${n} stars`,
                        "★",
                      ),
                    )
                  : button(
                      "yes",
                      mine === "yes",
                      options.ask || kinds[kind].ask,
                      kinds[kind].signs[mine ? 1 : 0],
                      options.ask,
                    )}
              </form>
            )}
            {count}
          </section>
        );
      },
    },

    best: {
      label: "List of the best liked",
      areas: ["content"],
      fresh: 600,
      render: async ({ insights, options }) => {
        const { kind } = options;
        const by = kind === "stars" ? "polls.stars" : `votes.${kinds[kind].vote}`;
        const most = await insights.find({
          sort: { [by]: -1 },
          limit: kind === "stars" ? 100 : 10,
        });
        const all = most.map((page) => ({ ...page, ...givenOf(kind, page) }));
        // By stars, five from one person shouldn't beat many fours: each starts with five threes.
        const fair = (v: (typeof all)[number]) => (average(v) * v.total + 15) / (v.total + 5);
        const best = kind === "stars" ? all.sort((a, b) => fair(b) - fair(a)).slice(0, 10) : all;
        return (
          best.length > 0 && (
            <ol class="cf-best">
              {best.map((page) => (
                <li key={page.id}>
                  <a href={page.url}>{page.title}</a>
                  {options.count && <small> {said(options, page)}</small>}
                </li>
              ))}
            </ol>
          )
        );
      },
    },
  },
  actions: {
    // Pressing the same one again takes it back. The widget then draws itself again.
    give: async ({ req, doc, user, options }) => {
      if (!doc) return;
      if (options.members && !user.isSignedIn) return { message: "Sign in to do this." };
      if (options.kind === "stars") {
        const { value } = req.form();
        if (value === (await user.polled(doc.id))) await user.unpoll(doc.id);
        else await user.poll(doc.id, value);
        return;
      }
      const { vote } = kinds[options.kind];
      if (await user.voted(doc.id, vote)) await user.unvote(doc.id, vote);
      else await user.vote(doc.id, vote);
    },
  },
});
