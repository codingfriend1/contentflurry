import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/**
 * Numbers a plugin keeps, such as how many of something are left in stock, seats at an event or
 * places in a class (D-207). None goes below 0, and either all of a change happens
 * or none of it, so two people can't both get the last one, and an order of several things takes all
 * of them or none.
 *
 * They belong to the plugin that keeps them, by a name and an id it chooses, such as `stock` and a
 * product's. Ids are for things, never people.
 */
export interface CountChange {
  /** Which count, such as `stock`. */
  name: string;
  /** Which one of it, such as a product's id. */
  id: string;
  /** Add this, or take it away when it's below 0. */
  by?: number;
  /** Or set it to this. */
  to?: number;
  /** The most it may become, such as a class's size. */
  max?: number;
}

/** In one change. A cart with more is more likely a mistake. */
export const mostCountChanges = 100;
const name = /^[a-z][a-z0-9-]{0,39}$/;

export class Counts {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** The plugin's numbers for these keys, 0 for one it never set. */
  read(p: Principal, count: string, keys: readonly string[]): Record<string, number> {
    const plugin = pluginOf(p);
    checkName(count);
    const out: Record<string, number> = {};
    for (const key of keys.slice(0, 200)) {
      checkKey(key);
      out[key] = this.host.db.pluginCounts.find({ plugin, name: count, key }).first()?.value ?? 0;
    }
    return out;
  }

  /**
   * Change several at once. Returns what each became, in the same order, or null when one would go
   * below 0 or past its `max`, and then nothing changed.
   */
  change(p: Principal, changes: readonly CountChange[]): number[] | null {
    const plugin = pluginOf(p);
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > mostCountChanges)
      wrong(`Change between 1 and ${mostCountChanges} counts at once.`);
    return this.host.tx(() => {
      const now = new Map<string, number>();
      const result: number[] = [];
      for (const c of changes) {
        checkName(c.name);
        checkKey(c.id);
        const id = JSON.stringify([c.name, c.id]);
        const before =
          now.get(id) ??
          this.host.db.pluginCounts.find({ plugin, name: c.name, key: c.id }).first()?.value ??
          0;
        const after = c.to !== undefined ? settable(c.to) : before + whole(c.by ?? 0);
        if (after < 0) return null;
        if (c.max !== undefined && after > c.max) return null;
        now.set(id, after);
        result.push(after);
      }
      for (const [id, value] of now) {
        const [count, key] = JSON.parse(id) as [string, string];
        this.host.db.pluginCounts.put({ plugin, name: count, key, value });
      }
      return result;
    });
  }
}

function wrong(reason: string): never {
  throw new ContentFlurryError("CF-PLG018", {
    reason: reason.replace(/^./, (c) => c.toLowerCase()),
  });
}
function whole(n: unknown): number {
  if (typeof n !== "number" || !Number.isSafeInteger(n)) wrong("A count changes by whole numbers.");
  return n;
}
function settable(n: unknown): number {
  const to = whole(n);
  if (to < 0) wrong("A count can't be below 0.");
  return to;
}
function checkName(count: unknown): void {
  if (typeof count !== "string" || !name.test(count))
    wrong('Name a count with lowercase letters, digits and dashes, such as "stock".');
}
function checkKey(key: unknown): void {
  if (typeof key !== "string" || key.length < 1 || key.length > 200)
    wrong("A count's id is text, up to 200 characters, such as a product's id.");
}
function pluginOf(p: Principal): string {
  if (p.kind !== "plugin") throw new Error("Only a plugin has counts of its own.");
  return p.id;
}
