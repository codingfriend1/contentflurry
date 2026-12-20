/** One thing the search can find: its name, where it is, what it says, and its address. */
export type SearchEntry = [title: string, where: string, text: string, url: string];

const plain = (markdown: string) =>
  markdown
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replaceAll("\\|", "|")
    .trim();

/** As the site makes a heading's id. */
export const anchor = (title: string) =>
  plain(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

/** The page, each of its headings, and each row of a table that starts with code. */
export function searchEntries(article: {
  type: string;
  slug: string;
  title: string;
  summary: string;
  section: string;
  text: string;
}): SearchEntry[] {
  const url = `/${article.type}/${article.slug}`;
  const entries: SearchEntry[] = [[article.title, article.section, article.summary, url]];
  let place = url;
  for (const line of article.text.replace(/```[\s\S]*?\n```/g, "").split("\n")) {
    const heading = /^#{2,4} (.+)$/.exec(line)?.[1];
    const [name = "", about = ""] = /^\| `/.test(line)
      ? line.slice(2).split(/(?<!\\) \|(?: |$)/)
      : [];
    if (heading) {
      place = `${url}#${anchor(heading)}`;
      entries.push([plain(heading), article.title, "", place]);
    } else if (name && article.type === "docs")
      entries.push([plain(name), article.title, /\p{L}/u.test(about) ? plain(about) : "", place]);
    else {
      // The first sentence under a heading says what it's about.
      const last = entries.at(-1);
      if (last && last[3] === place && !last[2] && /^[A-Z*[]/.test(line))
        last[2] = plain(line).slice(0, 140);
    }
  }
  return entries;
}
