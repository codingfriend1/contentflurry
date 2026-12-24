// The words on the home page and the code at /docs, kept apart from their markup so they're easy to edit. Every claim here
// is something ContentFlurry does today, and says what it's made to do, not what we guarantee.

/** The license, said once so the pages can't disagree. */
export const license = "MIT licensed: free to use, change and host, also for paid work.";

/** Each thing a developer writes, in one file. */
export const code = [
  {
    file: "contentflurry.config.ts",
    says: "Say what your site holds. You get an editor, pages and an API for it.",
    language: "ts",
    text: `recipes: {
  route: "/recipes/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    minutes: f.int({ indexed: true }),
    body: f.richText(),
  },
}`,
  },
  {
    file: "theme",
    says: "Draw it with Preact, on the server. Visitors get plain HTML.",
    language: "tsx",
    text: `export async function Home({ content }: LayoutProps) {
  const quick = await content.recipes.find({
    query: { minutes: { $lte: 20 } },
    sort: { minutes: 1 },
    limit: 3,
  });
  return quick.map((recipe) => (
    <a href={recipe.url}>{recipe.title}</a>
  ));
}`,
  },
  {
    file: "plugin",
    says: "Add a feature in one file. It runs in a sandbox and asks for what it uses.",
    language: "tsx",
    text: `export default definePlugin({
  name: "welcome",
  version: "1.0.0",
  description: "Welcomes people to each post.",
  widgets: {
    hello: {
      areas: ["article.start"],
      render: ({ doc }) => <p>Enjoy “{doc?.title}”!</p>,
    },
  },
});`,
  },
];

export const reasons = [
  {
    title: "Plugins that ask first",
    text: "They run in a sandbox, and use only what you approve.",
    link: "/guides/security",
  },
  {
    title: "Fast pages",
    text: "4 ms to serve an article in our test, against 171 ms on WordPress.",
    link: "/guides/speed",
  },
  {
    title: "Private to start with",
    text: "No tracking and no outside requests, unless you add them.",
    link: "/guides/features#look-after-people",
  },
  {
    title: "Yours to keep",
    text: "Open source, and your whole site is one folder.",
    link: "/guides/features#keep-it-yours",
  },
];
