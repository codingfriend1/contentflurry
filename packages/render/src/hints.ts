import type { SandboxKind } from "./resolve-module.ts";

/** What a plugin uses in place of what it would have in Node.js or a browser. */
const inPlugins: Record<string, string> = {
  fetch:
    'A plugin contacts others with `services`, such as `services.mailer.get("/v1/people")`, after naming them under `services` in its definition',
  process: "What the owner fills in goes under `settings`, and a key goes under `services`",
  setTimeout: "To do something later, use `schedules`",
  setInterval: "To do something again and again, use `schedules`",
  localStorage: "To keep something for a visitor, use `remembers`",
};
const inBrowsers = ["window", "document", "localStorage", "sessionStorage", "navigator", "alert"];
const inNode = ["require", "Buffer", "__dirname", "__filename", "global", "process"];

/** Says what to do about the mistakes that people who know JavaScript make first in a sandbox. */
export function withHint(message: string, kind: SandboxKind = "theme"): string {
  const name = /^'?([\w$]+)'? is not defined$/.exec(message)?.[1];
  if (name) {
    const instead =
      (kind === "plugin" && Object.hasOwn(inPlugins, name) ? inPlugins[name] : undefined) ??
      (inBrowsers.includes(name)
        ? "This code runs on the server, before there's a page. What runs in the browser goes in an `interactive` part"
        : inNode.includes(name)
          ? "This code runs in a sandbox, without what Node.js has"
          : undefined);
    return instead ? `${message}. ${instead}` : message;
  }
  return message === "not a function"
    ? "this calls something that isn't a function, often because of a misspelled name or a missing `await`"
    : message;
}
