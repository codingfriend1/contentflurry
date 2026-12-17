import { ContentFlurryError, htmlToText, isContentFlurryError } from "@contentflurry/core";
import type { Fetcher } from "./fetch.ts";
import type { WordPressSite, WpComment, WpItem, WpMedia, WpUser } from "./wordpress.ts";

const jsonMax = 50 * 1024 * 1024;
const maxPages = 100;

/** Read a WordPress site at its address, through the public API every one has. Only what's public is there. */
export async function readOnline(siteUrl: string, get: Fetcher): Promise<WordPressSite> {
  const base = siteUrl.trim().replace(/\/+$/, "");
  const address = /^https?:\/\//i.test(base) ? base : `https://${base}`;
  if (!URL.canParse(address))
    throw new ContentFlurryError("CF-IMP001", {
      url: base || "An empty address",
      reason: "it isn't a web address",
    });
  const root = new URL(address).toString().replace(/\/+$/, "");
  const notes: string[] = [];

  const json = async <T>(url: string): Promise<{ data: T; headers: Headers }> => {
    const res = await get(url, { maxBytes: jsonMax });
    if (res.status !== 200) {
      throw new ContentFlurryError("CF-IMP002", {
        url,
        reason: `it answered with status ${res.status}`,
      });
    }
    try {
      return { data: JSON.parse(new TextDecoder().decode(res.bytes)) as T, headers: res.headers };
    } catch {
      throw new ContentFlurryError("CF-IMP002", { url, reason: "the answer wasn't JSON" });
    }
  };
  const list = async <T>(endpoint: string): Promise<T[]> => {
    const all: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const { data, headers } = await json<T[]>(
        `${root}/wp-json/wp/v2/${endpoint}?per_page=100&page=${page}`,
      );
      all.push(...data);
      if (page >= Number(headers.get("x-wp-totalpages") ?? 1) || data.length === 0) break;
    }
    return all;
  };
  /** For what many sites keep to themselves: nothing instead of stopping the import. */
  const listIfOpen = async <T>(endpoint: string): Promise<T[] | null> => {
    try {
      return await list<T>(endpoint);
    } catch (err) {
      if (isContentFlurryError(err, "CF-IMP002")) return null;
      throw err;
    }
  };

  const info = (
    await json<{
      name?: string;
      description?: string;
      namespaces?: string[];
      timezone_string?: string;
      gmt_offset?: number | string;
      site_logo?: number;
      site_icon?: number;
    }>(`${root}/wp-json/`)
  ).data;
  if (!info.namespaces?.includes("wp/v2")) {
    throw new ContentFlurryError("CF-IMP002", {
      url: root,
      reason: "its REST API has no wp/v2 routes",
    });
  }
  return {
    root,
    title: htmlToText(info.name ?? ""),
    tagline: htmlToText(info.description ?? ""),
    ...(info.timezone_string ? { timezone: info.timezone_string } : {}),
    hours: Number(info.gmt_offset),
    logo: Number(info.site_logo),
    icon: Number(info.site_icon),
    categories: await list<WpItem>("categories"),
    tags: await list<WpItem>("tags"),
    pages: await list<WpItem>("pages"),
    posts: await list<WpItem>("posts"),
    media: await list<WpMedia>("media"),
    users: await listIfOpen<WpUser>("users"),
    async comments() {
      const found = await listIfOpen<WpComment>("comments");
      if (found && found.length >= maxPages * 100)
        notes.push(
          `The old site has a great many comments. The newest ${(maxPages * 100).toLocaleString("en")} were copied.`,
        );
      return found?.filter((c) => !c.status || c.status === "approved") ?? null;
    },
    home: () => get(`${root}/`, { maxBytes: 2 * 1024 * 1024 }),
    complete: false,
    notes,
  };
}
