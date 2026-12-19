import {
  definePlugin,
  el,
  type FragmentRequest,
  f,
  type RouteRequest,
  type Votes,
} from "@contentflurry/plugin-sdk";

// A heart, a thumbs up or stars under what's written. It's an example of a piece that answers: its
// form changes the piece itself, and the site counts without knowing who pressed.

const kinds = {
  heart: { signs: ["♡", "♥"], ask: "Give this a heart", one: "heart", many: "hearts" },
  like: { signs: ["👍", "👍"], ask: "Like this", one: "like", many: "likes" },
} as const;
const stars = ["1", "2", "3", "4", "5"];

const average = ({ total, by }: Omit<Votes, "mine">) =>
  total ? stars.reduce((sum, n) => sum + Number(n) * (by[n] ?? 0), 0) / total : 0;

/** “12 hearts”, or “4.3 of 5, from 12 ratings”. */
const said = (
  { kind, one, many }: { kind: keyof typeof kinds | "stars"; one?: string; many?: string },
  votes: Omit<Votes, "mine">,
): string => {
  const { total } = votes;
  const usual = kind === "stars" ? { one: "rating", many: "ratings" } : kinds[kind];
  const count = `${total} ${total === 1 ? one || usual.one : many || usual.many}`;
  return kind === "stars" ? `${average(votes).toFixed(1)} of 5, from ${count}` : count;
};

export default definePlugin({
  name: "reactions",
  version: "1.2.0",
  description: "Lets visitors give a heart, a thumbs up or stars to what you write.",
  votes: {
    heart: { what: "hearts", likes: ["yes"] },
    like: { what: "likes", likes: ["yes"] },
    stars: { what: "stars", values: stars, likes: ["4", "5"] },
  },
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
  fragments: {
    "article.end": {
      run: "ask",
      label: "Hearts, likes or stars",
      places: ["article.start", "article.end", "content"],
      answers: true,
    },
    content: { run: "best", label: "List of the best liked", places: ["content"], fresh: 600 },
  },
  routes: { give: "give" },
  handlers: {
    ask: ({ page, visitor }: FragmentRequest, { settings, votes }) => {
      if (!page || (page.type === "pages" && settings.where !== "all")) return "";
      if (page.type !== "posts" && settings.where === "post") return "";
      const { kind } = settings;
      const now = votes(kind, page.id);
      const closed = settings.members && visitor !== "member";
      const count =
        settings.count && now.total > 0 && el("p", { class: "cf-count" }, said(settings, now));
      if (closed && !count) return "";

      const button = (value: string, pressed: boolean, label: string, sign: string, words = "") =>
        el(
          "button",
          {
            type: "submit",
            id: `cf-give-${value}`,
            name: "value",
            value,
            class: pressed ? "cf-on" : "",
            "aria-pressed": now.mine === value,
            "aria-label": label,
            title: label,
          },
          sign,
          words && el("small", null, ` ${words}`),
        );
      return el(
        "section",
        { class: `cf-reactions cf-${kind}`, "aria-label": "Reactions" },
        !closed &&
          el(
            "form",
            { action: "/_p/reactions/give", method: "post" },
            ...(kind === "stars"
              ? stars.map((n) =>
                  button(
                    n,
                    Number(n) <= Number(now.mine),
                    n === "1" ? "1 star" : `${n} stars`,
                    "★",
                  ),
                )
              : [
                  button(
                    "yes",
                    now.mine === "yes",
                    settings.ask || kinds[kind].ask,
                    kinds[kind].signs[now.mine ? 1 : 0],
                    settings.ask,
                  ),
                ]),
          ),
        count,
      );
    },

    // Pressing the same one again takes it back. The piece then draws itself again.
    give: ({ form, page, visitor }: RouteRequest, { settings, vote, votes }) => {
      if (!page) return;
      if (settings.members && visitor !== "member") return { message: "Sign in to do this." };
      const { mine } = votes(settings.kind, page.id);
      vote(settings.kind, page.id, form.value === mine ? null : form.value);
    },

    best: (_, { mostVoted, settings }) => {
      const { kind } = settings;
      const all = mostVoted(kind, kind === "stars" ? 100 : 10);
      // By stars, five from one person shouldn't beat many fours: each starts with five threes.
      const fair = (v: (typeof all)[number]) => (average(v) * v.total + 15) / (v.total + 5);
      const best = kind === "stars" ? all.sort((a, b) => fair(b) - fair(a)).slice(0, 10) : all;
      return (
        best.length > 0 &&
        el(
          "ol",
          { class: "cf-best" },
          ...best.map((page) =>
            el(
              "li",
              null,
              el("a", { href: String(page.url) }, page.title),
              settings.count && el("small", null, ` ${said(settings, page)}`),
            ),
          ),
        )
      );
    },
  },
});
