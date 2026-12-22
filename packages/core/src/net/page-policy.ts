import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { videoPlayers } from "@contentflurry/schema/video";

/**
 * A script of `assets/page`, as it's put in a page: without its comments, indents and empty lines, which
 * every page would otherwise carry. The files keep no comment after code and no text over several lines,
 * which a test checks, so taking whole lines away is safe.
 */
const script = (name: string): string =>
  readFileSync(new URL(`../../assets/page/${name}.js`, import.meta.url), "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .join("\n");

/**
 * The five scripts a public page can run, each in its own file there. The first gives each interactive
 * part the height it asks for. Parts run in frames of their own, cut off from the site (D-127), so they
 * can't do it themselves.
 */
export const pageScript: string = script("heights");

/**
 * Another: when a visitor presses something in a plugin's piece that answers, only that piece
 * is drawn again, not the page (D-167). Without scripts the same form opens the answer as a page.
 *
 * The page is the same for everyone, so a browser remembers which pieces it answered and asks for its
 * own version of those. A piece's address is its `data-answers`.
 */
export const answerScript: string = script("answers");

/**
 * The third: "Show more" under a list puts the next items in the page, not the visitor in another
 * one (D-175). The link is the same page with a longer list, and what's new in it is taken over.
 */
export const moreScript: string = script("more");

/**
 * The fourth: a video's player loads only when someone presses play (D-201), so nobody's browser asks
 * YouTube or Vimeo for anything before they chose to watch. The link is the video's own page, which
 * opens without scripts; `data-play` is the player, and only one of the players is taken.
 */
export const playScript: string = script("play");

/**
 * And the last, only while the owner counts readers (D-176): for how long someone was really there and how
 * far they got down the text, told to the site itself when they leave. It stores nothing on their device,
 * and does nothing in a browser that asks not to be followed.
 */
export const countScript: string = script("count");

/** How a page's policy names a script, so that one runs and no other. */
export const scriptHash = (script: string): string =>
  `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/**
 * What a page made by a theme may load and do. No third-party requests by default (invariant 10). No
 * scripts but ours: a stranger's theme could otherwise act as whoever is signed in, with the admin at
 * the same address. No frames but video players: an interactive part could otherwise send its own frame
 * to another website, along with what the visitor typed.
 */
export const pagePolicy = (forms: "'self'" | "'none'"): string =>
  `default-src 'self'; script-src ${scriptHash(pageScript)} ${scriptHash(answerScript)} ${scriptHash(moreScript)} ${scriptHash(playScript)} ${scriptHash(countScript)}; img-src 'self' https: data:; media-src 'self' https:; frame-src 'self' ${videoPlayers}; object-src 'none'; base-uri 'self'; form-action ${forms}`;
