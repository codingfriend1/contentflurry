import {
  type Doc,
  errorFields,
  isRecord,
  type PublishItem,
  type PublishVerdict,
} from "@contentflurry/core";
import { runInSandboxNow } from "@contentflurry/render";
import { explain } from "../where.ts";
import type { Asks } from "./asks.ts";
import { mistake, type Running } from "./running.ts";

/** A check that only shows advice gets less time than one that decides. */
const aheadMs = 250;

/** Why a plugin says no. Anything but words (or nothing) is a mistake in the plugin. */
function reasonsIn(value: unknown): string[] {
  if (value === null || value === true) return [];
  const all = (Array.isArray(value) ? value : [value]).filter((v) => v !== null);
  if (!all.every((v) => typeof v === "string"))
    throw mistake("A check has to return its reasons as text, or nothing when all is well.");
  return all
    .map((v: string) => v.trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 5);
}

/** Plugins that look at something before it goes live. */
export class Checks {
  private readonly host: Running;
  private readonly asks: Asks;

  constructor(host: Running, asks: Asks) {
    this.host = host;
    this.asks = asks;
  }

  /**
   * Ask every plugin that may stop this from being published. It runs inside the broker's publish, so
   * nothing gets around it. While it checks, a plugin can read what it may read and nothing more.
   * Only clear reasons stop it: one that fails or takes too long doesn't (invariant 8). `ahead` is
   * for showing the reasons while someone is still writing.
   */
  publish(item: PublishItem, ahead: boolean): PublishVerdict[] {
    return this.host.active().flatMap((plugin) => {
      const { name, before } = plugin.info;
      const handler = before[`publish:${item.type}`] ?? before["publish:*"];
      if (!handler) return [];
      try {
        const { id, type, path, live } = item;
        const reader = this.host.principalAbout(name, type);
        const data = Object.fromEntries(
          Object.entries(item.data).filter(([field]) => this.host.broker.sees(reader, type, field)),
        );
        const doc = {
          ...data,
          id,
          type,
          slug: typeof data.slug === "string" ? data.slug : null,
          url: path,
          status: live ? "published" : "draft",
        };
        const out = runInSandboxNow({
          ...this.host.setup(plugin, handler, { doc }, (p, fn, args) => {
            if (fn === "content") {
              const own =
                isRecord(args) && isRecord(args.ask) && args.ask.id === id ? args.ask : null;
              return this.asks.content.call(
                p,
                own
                  ? { type, verb: (args as { verb: unknown }).verb, ask: { ...own, drafts: false } }
                  : args,
                {
                  read: "A check before publishing",
                  // What it links to is what it's about to link to.
                  ...(own
                    ? {
                        preview: {
                          ...item,
                          data,
                          slug: doc.slug,
                          status: "published",
                        } as unknown as Doc,
                      }
                    : {}),
                },
              );
            }
            return this.asks.look(fn, args, p);
          }),
          ...(ahead ? { limits: { ...this.host.limits, timeoutMs: aheadMs } } : {}),
        });
        return [
          { plugin: name, reasons: reasonsIn((JSON.parse(out) as { value: unknown }).value) },
        ];
      } catch (err) {
        const failed = explain(err, plugin.sources);
        if (!ahead)
          this.host.log?.warn("A plugin's check before publishing failed", {
            plugin: name,
            handler,
            ...errorFields(err),
            problem: failed,
          });
        return [{ plugin: name, reasons: [], failed }];
      }
    });
  }
}
