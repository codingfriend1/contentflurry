import { useMemo, useState } from "preact/hooks";
import entries from "./search-data.js";

type Entry = [title: string, where: string, text: string, url: string];

const all = (entries as Entry[]).map((entry) => ({
  entry,
  title: entry[0].toLowerCase(),
  rest: `${entry[1]} ${entry[2]}`.toLowerCase(),
}));

/** How well a place has every word: in its name, at the start of it, or only in what it says. */
function score(title: string, rest: string, words: string[]): number {
  let total = 0;
  for (const word of words) {
    const at = title.indexOf(word);
    if (at === 0) total += 12;
    else if (at > 0) total += /[\p{L}\p{N}]/u.test(title[at - 1] ?? "") ? 4 : 9;
    else if (rest.includes(word)) total += 2;
    else return 0;
  }
  // Of two that match as well, the shorter name is nearer to what was typed.
  return total - Math.min(title.length, 80) / 40;
}

export default function Search() {
  const [typed, setTyped] = useState("");
  const found = useMemo(() => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return (
      all
        .map(({ entry, title, rest }) => ({ entry, points: score(title, rest, words) }))
        .filter(({ points }) => points > 0)
        // The guides are for people with a site, so what's for developers comes first.
        .map(({ entry, points }) => ({
          entry,
          points: entry[3].startsWith("/docs/") ? points + 4 : points,
        }))
        .sort((a, b) => b.points - a.points)
        .slice(0, 8)
        .map(({ entry }) => entry)
    );
  }, [typed]);

  return (
    <div class="search">
      <label class="visually-hidden" for="q">
        Search the docs
      </label>
      <input
        id="q"
        type="search"
        placeholder="Search the docs"
        autocomplete="off"
        value={typed}
        onInput={(e) => setTyped(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") document.querySelector<HTMLElement>(".search a")?.click();
          if (e.key === "Escape") setTyped("");
        }}
      />
      <p class="visually-hidden" role="status">
        {typed.trim() ? `${found.length} found` : ""}
      </p>
      {typed.trim() && !found.length ? <p class="muted">Nothing found. Try another word.</p> : null}
      <ul>
        {found.map(([title, where, text, url]) => (
          <li key={url + title}>
            <a href={url}>
              <strong>{title}</strong>
              <small>{where}</small>
              {text ? <span>{text}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
