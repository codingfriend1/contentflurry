import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";
import { menuOf } from "../components/data.ts";
import { code } from "../components/pitch.ts";
import { Views } from "../components/Views.tsx";

const starts: Card[] = [
  ["I write code", "Build a small site, and meet every part of it.", "/docs/learn-in-20-minutes"],
  [
    "I work with Claude",
    "It builds your site and helps put it online.",
    "/guides/build-with-claude",
  ],
  ["I have a WordPress site", "Copy in your posts and pictures.", "/guides/import-from-wordpress"],
];

/** What each section of the menu is for, in a few words. */
const about: Record<string, string> = {
  Concepts: "What it does, who it's for, and why it's made this way.",
  "Getting started": "Make a site and put it online.",
  "Work with AI": "Claude and other agents, with limits you choose.",
  API: "Your own content, from code or another app.",
  Themes: "Change how it all looks.",
  Plugins: "Add a feature, in one file.",
  "More for plugins": "Payments, email, charts and other services.",
  Examples: "Finished features to copy.",
  Reference: "Every function, command and error.",
  "Write and publish": "Posts, pictures and drafts.",
  "Manage your site": "People, comments, email and backups.",
  "Ready-made plugins": "Hearts, insights, Mailchimp and more.",
};

type Card = [title: string, text: string, url: string];

const Cards = ({ cards }: { cards: Card[] }) => (
  <ul class="cards">
    {cards.map(([title, text, url]) => (
      <li key={url}>
        <a href={url}>
          <strong>{title}</strong>
          <span>{text}</span>
        </a>
      </li>
    ))}
  </ul>
);

/** What a developer writes, a tab for each of the three parts. */
const Code = () => (
  <div class="code">
    <h2>What you write</h2>
    <Views
      name="code"
      label="Examples"
      views={code.map(({ file, says, language, text }) => ({
        tab: file,
        says,
        body: (
          <RichText
            value={{
              type: "doc",
              content: [
                { type: "codeBlock", attrs: { language }, content: [{ type: "text", text }] },
              ],
            }}
          />
        ),
      }))}
    />
  </div>
);

/** Where to begin, at /docs. At /guides, only what's for people who don't write code. */
export async function Docs({ doc, content }: LayoutProps) {
  const guides = doc?.slug === "guides";
  const parts = (await menuOf(content)).filter((p) => !guides || p.name !== "Build with code");
  return (
    <div class="wrap index">
      <h1>{guides ? "Guides" : "Docs"}</h1>
      <p class="lede">What describes you?</p>
      <Cards cards={starts} />
      {guides ? null : <Code />}
      {parts.map(({ name, sections }) => (
        <div key={name}>
          <h2>{name}</h2>
          <Cards
            cards={sections.map((s) => [s.name, about[s.name] ?? "", s.pages[0]?.url ?? "/docs"])}
          />
        </div>
      ))}
    </div>
  );
}

/** What people build most, each with all of its code, at /examples. */
export async function Examples({ content }: LayoutProps) {
  const sections = (await menuOf(content)).flatMap((part) => part.sections);
  const pages = sections.find(({ name }) => name === "Examples")?.pages ?? [];
  return (
    <div class="wrap index">
      <h1>Examples</h1>
      <p class="lede">Finished features to copy.</p>
      <Cards cards={pages.map((page) => [page.title, page.summary, page.url])} />
    </div>
  );
}
