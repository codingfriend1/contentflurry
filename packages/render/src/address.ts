/**
 * What an address can say about how its page is shown, such as `/blog?view=most-read&more=latest-3`:
 * the theme's name for an order or filter, and how many steps of each list to show. Themes see nothing
 * else of what follows the `?`, so that can't make a page that isn't the same for everyone.
 */
export interface PageAddress {
  path: string;
  view: string;
  more: Record<string, number>;
  /** The same address, always written the same way, to keep its page under. */
  key: string;
}

/** The most steps of one list, and the most lists, that an address can ask for. */
const most = { steps: 500, lists: 10 };

export function pageAddress(address: string): PageAddress {
  const [path = "/", search = ""] = address.split(/\?(.*)/s);
  const asked = new URLSearchParams(search);
  const view = /^[a-z][a-z0-9-]{0,39}$/.exec(asked.get("view") ?? "")?.[0] ?? "";
  const steps = (asked.get("more") ?? "")
    .split(".")
    .slice(0, most.lists)
    .flatMap((list): [string, number][] => {
      const [, name, step] = /^([a-z](?:[a-z0-9-]{0,38}[a-z0-9])?)-(\d{1,3})$/.exec(list) ?? [];
      const n = Math.min(Number(step), most.steps);
      return name && n > 1 ? [[name, n]] : [];
    })
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const more = Object.fromEntries(steps);
  const key = `${path}${view || steps.length ? `?${view}&${JSON.stringify(more)}` : ""}`;
  return { path, view, more, key };
}
