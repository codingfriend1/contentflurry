import { createHmac } from "node:crypto";
import type { Broker, CdnAccount, Logger } from "@contentflurry/core";
import { type OutboundResult, sendOutside } from "@contentflurry/outbound";

/**
 * Lets Cloudflare keep copies of the site's pages near visitors, and tells it which ones are out of
 * date after a change (D-129). Off until the owner sets it up. Each page carries the same tags it's
 * kept under here, so only what a change touches is drawn again.
 */

/** The longest Cloudflare keeps a page, so an old one is gone by then even if it can't be told. */
export const cdnSeconds = 3600;
/** A page with more than this goes with every change instead. Web servers refuse very long headers. */
const mostTags = 150;
/** The most Cloudflare takes at once. */
const perRequest = 100;
const soonMs = 1000;
/** Cloudflare's free plan takes 5 requests a minute, after the first 25. */
const againMs = 15_000;
const longestWaitMs = 300_000;

/** On everything. */
const everything = "*";
/** On pages that any change can matter to. */
const anything = "any";

export type CdnRequest = (
  url: string,
  message: { method: string; headers: Record<string, string>; body?: string | undefined },
) => Promise<OutboundResult>;

export interface Cdn {
  /** For a page anyone may see. Empty while Cloudflare is off or the page can't be kept. */
  headers(tags: readonly string[], seconds: number, always?: boolean): Record<string, string>;
  /** What changed. */
  changed(tags: readonly string[]): void;
  /** Clear everything kept for this site now. Says what's wrong, if anything. Also how settings are tried. */
  clear(account?: CdnAccount): Promise<string | null>;
  /** Look at the site from outside, the way a visitor gets it. */
  look(url: string): Promise<CdnLook>;
  stop(): void;
}

/** `keeps`: working. The rest say what isn't. */
type CdnLook =
  | { found: "keeps" | "not-in-front" | "no-rule" | "not-kept" | "members-too" }
  | { found: "no-answer"; problem: string };

export function startCdn(options: {
  broker: Broker;
  secret: string;
  log: Logger;
  send?: CdnRequest;
}): Cdn {
  const { broker, secret, log } = options;
  const send: CdnRequest = options.send ?? ((url, m) => sendOutside(url, m, { maxBytes: 100_000 }));
  // Tags say what's inside, such as which drafts exist, and have to be short and plain. Two sites in one
  // zone also mustn't clear each other's pages.
  const named = (tag: string) =>
    `cf${createHmac("sha256", secret).update(`cdn:${tag}`).digest("hex").slice(0, 12)}`;

  // What Cloudflare still has to hear, and how many times. A page that left here just before a change
  // can reach it just after, so it's told twice.
  const waiting = new Map<string, { left: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let stopped = false;
  let failures = 0;

  const purge = async (account: CdnAccount, tags: readonly string[]): Promise<string | null> => {
    const answer = await send(
      `https://api.cloudflare.com/client/v4/zones/${account.zone}/purge_cache`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${account.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tags: tags.map(named) }),
      },
    );
    return "problem" in answer
      ? `We couldn't reach Cloudflare. ${answer.problem}`
      : problemIn(answer.status, answer.body);
  };

  const plan = (ms: number) => {
    if (stopped || busy) return;
    clearTimeout(timer);
    timer = setTimeout(() => void tell(), ms);
    timer.unref();
  };

  const tell = async () => {
    const account = broker.cdn.account(secret);
    if (!account) return waiting.clear();
    const taken = [...waiting];
    if (!taken.length) return;
    busy = true;
    const tags = taken.map(([tag]) => tag);
    const all = tags.includes(everything) || tags.length >= perRequest;
    let problem: string | null;
    try {
      problem =
        "problem" in account
          ? account.problem
          : await purge(account, all ? [everything] : [...tags, anything]);
    } catch {
      problem = "We couldn't reach Cloudflare";
    }
    busy = false;
    if (stopped) return;
    broker.cdn.record(problem);
    if (problem) {
      if (!failures++) log.warn("Couldn't tell Cloudflare what changed", { problem });
      return plan(Math.min(againMs * 2 ** (failures - 1), longestWaitMs));
    }
    failures = 0;
    // Changed again meanwhile: that one still has to be told twice.
    for (const [tag, entry] of taken)
      if (waiting.get(tag) === entry && --entry.left <= 0) waiting.delete(tag);
    if (waiting.size) plan([...waiting.values()].some((x) => x.left > 1) ? soonMs : againMs);
  };

  const changed = (tags: readonly string[]) => {
    if (stopped || !broker.cdn.isOn()) return;
    for (const tag of tags) waiting.set(tag, { left: 2 });
    // While Cloudflare doesn't answer, the next try takes this along.
    if (!failures) plan(soonMs);
  };

  // The theme, the settings or this program may have changed while the site was off.
  changed([everything]);

  return {
    headers(tags, seconds, always = false) {
      if (seconds < 1 || !broker.cdn.isOn()) return {};
      const own = always || tags.length > mostTags ? [anything] : tags;
      return {
        "Cloudflare-CDN-Cache-Control": `max-age=${seconds}`,
        "Cache-Tag": [everything, ...own].map(named).join(","),
      };
    },
    changed,
    async clear(given) {
      const account = given ?? broker.cdn.account(secret);
      if (!account) return null;
      if ("problem" in account) return account.problem;
      failures = 0;
      return purge(account, [everything]);
    },
    async look(url) {
      const get = (cookie?: string) =>
        send(url, {
          method: "GET",
          headers: { "User-Agent": "ContentFlurry", ...(cookie ? { Cookie: cookie } : {}) },
        });
      let last = "";
      // The first visit can be the one that brings the page to Cloudflare.
      for (let i = 0; i < 3 && last !== "HIT"; i++) {
        const answer = await get();
        if ("problem" in answer) return { found: "no-answer", problem: answer.problem };
        if (!answer.headers["cf-ray"]) return { found: "not-in-front" };
        last = answer.headers["cf-cache-status"] ?? "";
      }
      if (last !== "HIT") return { found: !last || last === "DYNAMIC" ? "no-rule" : "not-kept" };
      const member = await get("cf_member=check");
      if (!("problem" in member) && member.headers["cf-cache-status"] === "HIT")
        return { found: "members-too" };
      return { found: "keeps" };
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

function problemIn(status: number, body: string): string | null {
  let answer: { success?: unknown; errors?: { code?: unknown; message?: unknown }[] } = {};
  try {
    answer = JSON.parse(body);
  } catch {}
  if (status === 200 && answer.success === true) return null;
  if (status === 429) return "Cloudflare asked us to wait, because too much changed at once";
  const said = answer.errors?.[0];
  if (status === 401 || status === 403)
    return "Cloudflare didn't accept the token. It needs the permission Cache Purge, for this website";
  // The address has the zone in it, so one that doesn't exist isn't found.
  if (status === 404 || said?.code === 7003)
    return "Cloudflare doesn't know that Zone ID. Copy it again from the website's Overview page";
  const words = typeof said?.message === "string" ? said.message.slice(0, 200) : "";
  return words ? `Cloudflare said: ${words}` : `Cloudflare answered with an error (${status})`;
}
