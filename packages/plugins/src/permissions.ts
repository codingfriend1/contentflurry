import { type Permission, type PluginSchedule, pluginEvents } from "@contentflurry/core";

// The permissions a plugin may ask for in this release. Others in the vocabulary (net:, secrets:,
// route:public, …) arrive with the host functions that need them.
const supported =
  /^(content:(read|readDrafts|write|publish|delete):([a-z][a-z0-9_]*|\*)|media:(read|write)|email:send)$/;

export function isSupportedPermission(p: string): boolean {
  return supported.test(p);
}

const things = (target: string) =>
  target === "*" ? "all your content" : `your ${target.replaceAll("_", " ")}s`;

// What a plugin reacts to, and how often it runs by itself, is approved like a permission. It's worked
// out from the plugin's `on` and `schedules`, so a plugin can't do either without it showing.
const eventAsk = (event: string) => `event:${event}`;
const scheduleAsk = (s: PluginSchedule) => `schedule:${s.every}`;

export function asksOf(info: {
  on: Record<string, string>;
  schedules: Record<string, PluginSchedule>;
}): Permission[] {
  return [
    ...Object.keys(info.on).map(eventAsk),
    ...new Set(Object.values(info.schedules).map(scheduleAsk)),
  ];
}

/** Whether something approved is one of those, and so gives no right to read or change anything. */
export const isAsk = (p: Permission): boolean => /^(event|schedule):/.test(p);

/** What's wrong with an event a plugin wants to hear about, or null. */
export function eventProblem(name: string): string | null {
  const [event = "", type, ...more] = name.split(":");
  const known = Object.hasOwn(pluginEvents, event)
    ? pluginEvents[event as keyof typeof pluginEvents]
    : null;
  if (!known)
    return `there is no event called "${event}". Use ${Object.entries(pluginEvents)
      .map(([n, e]) => `"${n}${e.typed ? ":post" : ""}"`)
      .join(", ")}`;
  if (known.typed && (!type || more.length || !/^([a-z][a-z0-9_]*|\*)$/.test(type)))
    return `"${name}" has to say for which content: "${event}:post", or "${event}:*" for all of it`;
  if (!known.typed && type !== undefined) return `"${name}" is just "${event}"`;
  return null;
}

/** The plain-language line the owner reads before approving a plugin. */
export function describePermission(p: Permission): string {
  const [area, action, target = "*"] = p.split(":");
  if (area === "content") {
    switch (action) {
      case "read":
        return `Read ${things(target)} (published)`;
      case "readDrafts":
        return `Read unpublished drafts of ${things(target)}`;
      case "write":
        return `Create and change drafts of ${things(target)}`;
      case "publish":
        return `Publish and unpublish ${things(target)}`;
      case "delete":
        return `Move ${things(target)} to the trash`;
    }
  }
  if (area === "schedule") return `Run by itself every ${action}`;
  if (area === "event") {
    const event = pluginEvents[action as keyof typeof pluginEvents];
    if (!event) return p;
    return event.typed
      ? `Do something when ${target === "*" ? "any of your pages, posts or other content" : things(target)} ${event.words}`
      : `Do something ${event.words.charAt(0).toLowerCase()}${event.words.slice(1)}`;
  }
  if (p === "media:read") return "See your images";
  if (p === "media:write") return "Add images";
  if (p === "email:send") return "Send email to you, the site owner";
  return p;
}

/** What a plugin may always do with the content types it owns. */
export function ownTypePermissions(types: readonly string[]): Permission[] {
  return types.flatMap((t) =>
    ["read", "readDrafts", "write", "publish", "delete"].map((a) => `content:${a}:${t}`),
  );
}
