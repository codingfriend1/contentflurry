import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/**
 * Small things a plugin keeps for itself between calls, such as when it last asked a service (D-225).
 * What people would look for is content, and what's about someone has a type or a kind of its own, so
 * the owner sees it and it goes when they're erased.
 */

/** For one key, as JSON. */
export const mostStored = 100_000;
/** For one plugin. With more, it's content. */
export const mostStoredKeys = 200;

interface StorageHost extends BrokerHost {
  changed(tags: string[]): void;
}

export class PluginStorage {
  private readonly host: StorageHost;

  constructor(host: StorageHost) {
    this.host = host;
  }

  get(p: Principal, key: string): unknown {
    return this.host.db.pluginStorage.find({ plugin: pluginOf(p), key }).first()?.value ?? null;
  }

  /** Keep this, or forget it with null. */
  set(p: Principal, key: unknown, value: unknown): void {
    const plugin = pluginOf(p);
    if (typeof key !== "string" || !key || key.length > 200)
      wrong("a key is text, up to 200 characters, such as “last-sync”");
    const { pluginStorage } = this.host.db;
    const text = JSON.stringify(value ?? null);
    if (text.length > mostStored) wrong(`it keeps up to ${mostStored} characters for a key`);
    const before = pluginStorage.find({ plugin, key }).first();
    if (JSON.stringify(before?.value ?? null) === text) return;
    if (text === "null") pluginStorage.find({ plugin, key }).remove();
    else {
      if (!before && pluginStorage.find({ plugin }).count() >= mostStoredKeys)
        wrong(`it keeps up to ${mostStoredKeys} keys. Use a content type for a longer list`);
      pluginStorage.put({ plugin, key, value: JSON.parse(text) as unknown });
    }
    // Pages with a widget that read it are drawn again.
    this.host.changed([storageTag(p.name, key)]);
  }
}

export const storageTag = (plugin: string, key: string): string => `storage:${plugin}:${key}`;

function wrong(reason: string): never {
  throw new ContentFlurryError("CF-PLG022", { reason });
}

function pluginOf(p: Principal): string {
  if (p.kind !== "plugin") throw new Error("Only a plugin has storage of its own.");
  return p.id;
}
