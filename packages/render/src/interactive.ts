import { createHash } from "node:crypto";
import { scriptHash } from "@contentflurry/core";
import { resolveModule } from "@contentflurry/sandbox";
import { transform } from "sucrase";
import { SandboxError, type SandboxKind, spaces } from "./sandbox.ts";
import { vendorModules } from "./vendor.ts";

/**
 * A theme's or plugin's interactive parts (D-127): the files in its `interactive` folder, each a component
 * that runs in the visitor's browser. Anyone's can have them, and the admin is at the same address
 * as the site, so a part gets a frame that the browser treats as another website: it can't read the
 * page around it, cookies or the admin, and it loads nothing from elsewhere.
 */
export interface InteractiveFile {
  type: string;
  body: string;
  headers: Record<string, string>;
}

/** Where the browser finds them. Their names change with their content, so they can be kept for good. */
const address = "/_interactive/";

// The theme's own styles still apply inside. These only make the frame fit in with the page around it.
const start = `
const { h, render } = require("preact");
const Part = require(part).default;
const box = document.getElementById("part");
for (const [name, value] of Object.entries({ margin: "0", padding: "0", "min-height": "0", background: "transparent" }))
  for (const el of [document.documentElement, document.body]) el.style.setProperty(name, value, "important");
box.style.display = "flow-root";
render(h(Part, JSON.parse(window.name || "{}")), box);
new ResizeObserver(() => parent.postMessage({ cfHeight: box.getBoundingClientRect().height }, "*")).observe(box);
`;

/** One script with the part and only the modules it uses. */
function bundle(entry: string, modules: Record<string, string>, kind: SandboxKind): string {
  const known = new Set(Object.keys(modules));
  const used = new Map<string, string>();
  const add = (name: string) => {
    if (used.has(name)) return;
    used.set(name, "");
    const needs = new Map<string, string>();
    const code = transform(modules[name] as string, { transforms: ["imports"] }).code;
    for (const [, spec = ""] of code.matchAll(/\brequire\(['"]([^'"]+)['"]\)/g))
      needs.set(spec, resolveModule(name, spec, known, spaces[kind]));
    used.set(
      name,
      `${JSON.stringify(name)}:[function(require,exports){${code}\n},${JSON.stringify(Object.fromEntries(needs))}]`,
    );
    for (const need of needs.values()) add(need);
  };
  add("preact");
  add(entry);
  // Calls between browsers are the one way out that a policy doesn't close.
  const script = `(()=>{"use strict";for(const out of["RTCPeerConnection","webkitRTCPeerConnection"])delete globalThis[out];const all={${[...used.values()].join(",")}},ready={};
const load=(name)=>{if(!ready[name]){ready[name]={};all[name][0]((spec)=>load(all[name][1][spec]),ready[name])}return ready[name]};
((require,part)=>{${start}})(load,${JSON.stringify(entry)})})()`;
  // Inside a page, these would end the script or start a comment. In a string they mean the same.
  return script.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
}

const named = (name: string, body: string, ending: string) =>
  `${name}-${createHash("sha256").update(body).digest("hex").slice(0, 16)}.${ending}`;

/** The files for every part, by file name, and which one belongs to each part. */
export interface InteractiveParts {
  files: Map<string, InteractiveFile>;
  parts: Map<string, string>;
}

/** `css` is the theme's own. A plugin's parts use whatever the live theme has. */
export function interactiveFiles(
  kind: SandboxKind,
  own: Record<string, string>,
  css?: string,
): InteractiveParts {
  const files = new Map<string, InteractiveFile>();
  const parts = new Map<string, string>();
  const entries = Object.keys(own).flatMap((module) => {
    const name = /^\w+:interactive\/([\w-]+)\.[jt]sx$/.exec(module)?.[1];
    return name ? [{ module, name }] : [];
  });
  if (!entries.length) return { files, parts };
  const { "preact-render-to-string": _, ...vendor } = vendorModules();
  // The browser's own last: a plugin's JSX means something else on the server.
  const modules = { ...own, ...vendor };
  let styles = "/_theme/styles.css";
  if (css !== undefined) {
    const file = named("styles", css, "css");
    styles = address + file;
    files.set(file, { type: "text/css; charset=utf-8", body: css, headers: {} });
  }
  for (const { module, name } of entries) {
    const script = bundle(module, modules, kind);
    const body = `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${name}</title><base target="_top"><link rel="stylesheet" href="${styles}"><link rel="stylesheet" href="/_theme/tokens.css"></head><body><div id="part"></div><script>${script}</script></body></html>`;
    const file = named(name, body, "html");
    parts.set(name, file);
    files.set(file, {
      type: "text/html; charset=utf-8",
      body,
      headers: {
        // `sandbox` here as well as on the frame, so opening the address by itself is no way round it.
        "Content-Security-Policy": `sandbox allow-scripts allow-top-navigation-by-user-activation; default-src 'none'; script-src ${scriptHash(script)}; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
        "X-Robots-Tag": "noindex",
      },
    });
  }
  return { files, parts };
}

/** How the SDK's `Interactive` starts. */
export const interactiveFrame = '<iframe class="cf-interactive" src="';

/** The frame of a plugin's part, as the SDK's `Interactive` draws a theme's. The title and what it's given are text. */
export const partFrame = (
  file: string,
  { title, props, height }: { title: string; props: string; height: number },
): string =>
  `${interactiveFrame}${address}${file}" name="${escapeHtml(props)}" title="${escapeHtml(title)}" width="100%" height="${height}" frameborder="0" loading="lazy" sandbox="allow-scripts allow-top-navigation-by-user-activation"></iframe>`;

/** Text as HTML, in a page or an attribute. */
export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Points each frame the theme drew at its file. Throws for a part the theme doesn't have. */
export const placeParts = (html: string, parts: ReadonlyMap<string, string>): string =>
  html.replace(
    /(<iframe class="cf-interactive") src="\/_interactive\/([\w-]+)"/g,
    (_all, frame: string, name: string) => {
      const file = parts.get(name);
      if (!file)
        throw new SandboxError(
          "error",
          `The theme shows an interactive part called "${name}", but it has no interactive/${name}.tsx`,
        );
      return `${frame} src="${address}${file}"`;
    },
  );
