import * as z from "zod";

/**
 * What a visit can be told from, in a few words that fit many people (D-176). The browser's name and the
 * address someone came from go in, and only these words come out.
 */

export const visitSources = [
  "direct",
  "internal",
  "search",
  "social",
  "ai",
  "email",
  "referral",
] as const;
export type VisitSource = (typeof visitSources)[number];
export const visitDevices = ["phone", "tablet", "computer"] as const;
export type VisitDevice = (typeof visitDevices)[number];

/** A part of a website's name → what to call it. The first that fits counts, so closer ones go first. */
const known: [VisitSource, Record<string, string>][] = [
  [
    "email",
    {
      "mail.google.com": "Gmail",
      "com.google.android.gm": "Gmail",
      "outlook.live.com": "Outlook",
      "outlook.office.com": "Outlook",
      "outlook.office365.com": "Outlook",
      "mail.yahoo.com": "Yahoo Mail",
      "mail.proton.me": "Proton Mail",
      "app.fastmail.com": "Fastmail",
    },
  ],
  [
    "ai",
    {
      "chatgpt.com": "ChatGPT",
      "chat.openai.com": "ChatGPT",
      "claude.ai": "Claude",
      "gemini.google.com": "Gemini",
      "copilot.microsoft.com": "Copilot",
      "perplexity.ai": "Perplexity",
      "chat.deepseek.com": "DeepSeek",
      "chat.mistral.ai": "Mistral",
      "grok.com": "Grok",
      "meta.ai": "Meta AI",
      "you.com": "You.com",
      "poe.com": "Poe",
    },
  ],
  [
    "search",
    {
      "bing.com": "Bing",
      "duckduckgo.com": "DuckDuckGo",
      "ecosia.org": "Ecosia",
      "qwant.com": "Qwant",
      "startpage.com": "Startpage",
      "search.brave.com": "Brave",
      "search.yahoo.com": "Yahoo",
      "kagi.com": "Kagi",
      "baidu.com": "Baidu",
      "com.google.android.googlequicksearchbox": "Google",
    },
  ],
  [
    "social",
    {
      "facebook.com": "Facebook",
      "instagram.com": "Instagram",
      "threads.net": "Threads",
      "threads.com": "Threads",
      "x.com": "X",
      "twitter.com": "X",
      "t.co": "X",
      "linkedin.com": "LinkedIn",
      "lnkd.in": "LinkedIn",
      "reddit.com": "Reddit",
      "youtube.com": "YouTube",
      "youtu.be": "YouTube",
      "tiktok.com": "TikTok",
      "bsky.app": "Bluesky",
      "mastodon.social": "Mastodon",
      "whatsapp.com": "WhatsApp",
      "t.me": "Telegram",
      "telegram.org": "Telegram",
      "discord.com": "Discord",
      "snapchat.com": "Snapchat",
      "tumblr.com": "Tumblr",
      "news.ycombinator.com": "Hacker News",
    },
  ],
];

/** Those with an address in every country. */
const everywhere: [RegExp, VisitSource, string][] = [
  [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, "search", "Google"],
  [/(^|\.)yandex\.[a-z]{2,3}(\.[a-z]{2})?$/, "search", "Yandex"],
  [/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/, "social", "Pinterest"],
];

function sourceOf(host: string): { source: VisitSource; site: string } | null {
  for (const [source, sites] of known)
    for (const [site, name] of Object.entries(sites))
      if (host === site || host.endsWith(`.${site}`)) return { source, site: name };
  const [, source, site] = everywhere.find(([is]) => is.test(host)) ?? [];
  return source && site ? { source, site } : null;
}

/** The name in a link's `utm_source`, such as `facebook` or `newsletter`. */
function sourceCalled(name: string): { source: VisitSource; site: string } | null {
  const bare = name.toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (bare.includes(".")) return sourceOf(bare);
  for (const [source, sites] of known)
    for (const site of Object.values(sites))
      if (site.toLowerCase().replace(/[^a-z0-9]/g, "") === bare) return { source, site };
  return sourceOf(`${bare}.com`);
}

/** Someone's own words from a link, unless it could be an address or a long code that stands for a person. */
const fromLink = (value: string | null): string => {
  const text = (value ?? "").trim();
  return /^[\p{L}\p{N} ._-]{1,60}$/u.test(text) && !/\d{6}|[0-9a-f]{16}/i.test(text) ? text : "";
};

/**
 * Where a visit came from. `referrer` is the address of the page before, `search` what followed the `?`
 * of this one, and `host` the site's own. `cameFrom` is the page of this site they came from.
 */
export function visitFrom(
  referrer: string,
  search: string,
  host: string,
): { source: VisitSource; site: string; campaign: string; cameFrom: string } {
  const before = URL.canParse(referrer) ? new URL(referrer) : null;
  if (before?.host === host)
    return { source: "internal", site: "", campaign: "", cameFrom: before.pathname };
  const link = new URLSearchParams(search);
  const campaign = fromLink(link.get("utm_campaign"));
  const name = fromLink(link.get("utm_source"));
  const told = { campaign, cameFrom: "" };
  // What a link says is closer to the truth: apps often don't say where someone came from.
  if (/^(e-?mail|newsletter)$/i.test(link.get("utm_medium") ?? ""))
    return { source: "email", site: name, ...told };
  if (name) return { ...(sourceCalled(name) ?? { source: "referral", site: name }), ...told };
  if (!before || !/^(https?|android-app):$/.test(before.protocol))
    return { source: "direct", site: "", ...told };
  const site = before.hostname.toLowerCase().replace(/^www\./, "");
  return { ...(sourceOf(site) ?? { source: "referral", site: site.slice(0, 100) }), ...told };
}

/** `touch` tells a newer iPad, which says it's a Mac, from a computer. */
export function visitDevice(browser: string, touch: boolean): VisitDevice {
  if (/ipad|tablet|silk|playbook/i.test(browser)) return "tablet";
  if (/android/i.test(browser)) return /mobile/i.test(browser) ? "phone" : "tablet";
  if (/mobi|iphone|ipod/i.test(browser)) return "phone";
  return touch && /macintosh/i.test(browser) ? "tablet" : "computer";
}

/** Whether a browser says itself that it's a program: a search engine, a checker, a script. */
export const isRobot = (browser: string): boolean =>
  !browser ||
  /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|preview|monitor|scan|python|curl|wget|java\/|okhttp|axios|node-fetch|phantom|puppeteer|playwright|selenium/i.test(
    browser,
  );

const report = z.object({
  id: z.string().regex(/^[\w-]{20}$/),
  path: z.string().startsWith("/").max(500),
  seconds: z.number().min(0),
  depth: z.number().min(0).max(100),
  referrer: z.string().max(4000).default(""),
  search: z.string().max(4000).default(""),
  touch: z.boolean().default(false),
  robot: z.boolean().default(false),
});

/** What our own script said about one opening of a page (see `countScript`), or null if it's something else. */
export const readReport = (sent: unknown): z.infer<typeof report> | null =>
  report.safeParse(sent).data ?? null;
