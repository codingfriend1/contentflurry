import {
  type ExtensionKind,
  type ExtensionUpdate,
  isContentFlurryError,
  type PackageVersion,
} from "@contentflurry/core";
import type { Context } from "hono";
import { html } from "hono/html";
import type { AdminEnv } from "./env.ts";
import type { Html } from "./html.ts";
import type { Extensions, NpmAbout } from "./options.ts";
import { formData } from "./session.ts";

// What the pages about themes and plugins have in common (D-156): getting one from npm, and what an
// update brings.

const words = {
  theme: {
    page: "Theme",
    at: "/admin/theme",
    get: "Get a theme from npm",
    example: "contentflurry-theme-harbor",
    before: "You see your own site in it before anything changes for visitors.",
  },
  plugin: {
    page: "Plugins",
    at: "/admin/plugins",
    get: "Add a plugin from npm",
    example: "contentflurry-plugin-guestbook",
    before: "You see what it does and may do before anything is added.",
  },
} satisfies Record<ExtensionKind, Record<string, string>>;

export const npmLink = (name: string) =>
  html`<a href="https://www.npmjs.com/package/${name}" target="_blank" rel="noopener noreferrer">${name}</a>`;

export const whoMadeIt = (
  kind: ExtensionKind,
  offer: PackageVersion & { about: NpmAbout },
) => html`${
  offer.about.deprecated
    ? html`<section class="card must-choose">
  <h2>Its maker says not to use it any more</h2>
  <p>${offer.about.deprecated}</p>
  </section>`
    : ""
}
      <section class="card"><h2>Who made it</h2>
        <ul>
          <li>${npmLink(offer.package)}, version ${offer.version}</li>
          ${offer.about.publisher ? html`<li>Published by <strong>${offer.about.publisher}</strong> on npm</li>` : ""}
          ${offer.about.license ? html`<li>License: ${offer.about.license}</li>` : ""}
          <li>${offer.about.repository ? html`<a href="${offer.about.repository}" target="_blank" rel="noopener noreferrer">Its source code</a>` : "It doesn't say where its source code is"}</li>
        </ul>
        <p class="warning"><strong>ContentFlurry didn't check this ${kind}.</strong> Add it only if you trust the people who made it.</p>
      </section>`;

const npmForm = (kind: ExtensionKind, fields: Html, typed = "") =>
  html`<form method="post" action="${words[kind].at}/npm/look" data-busy="Asking npm…">${fields}
      <label for="npm-${kind}">Name on npm</label>
      <div class="copy-row"><input id="npm-${kind}" name="package" value="${typed}" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${words[kind].example}" /><button class="primary">Look it up</button></div>
      <p class="muted">${words[kind].before} npm sees your server's address, and nothing about you or your visitors.</p></form>`;

export const npmCard = (kind: ExtensionKind, fields: Html) =>
  html`<section class="card"><h2>${words[kind].get}</h2>
              <p>Anyone can publish a ${kind} on npm, a public library of code. <a href="https://www.npmjs.com/search?q=keywords:contentflurry-${kind}" target="_blank" rel="noopener noreferrer">Browse ContentFlurry ${kind}s on npm</a>, then copy the name of the one you want.</p>
              ${npmForm(kind, fields)}</section>`;

/** Looking one up shows what it is first. A mistake keeps what was typed. */
export const npmLookup =
  (kind: ExtensionKind, extensionsOf: (c: Context<AdminEnv>) => Extensions | undefined) =>
  async (c: Context<AdminEnv>) => {
    const { page, hidden, me, fail } = c.var;
    const { at, get, page: title } = words[kind];
    const extensions = extensionsOf(c);
    if (!extensions?.offersNpm) return c.notFound();
    const typed = String(formData(c).package ?? "");
    try {
      const found = await extensions.look(me, typed);
      return c.redirect(`${at}/npm/look?${new URLSearchParams({ ...found })}`, 303);
    } catch (err) {
      if (!isContentFlurryError(err, "CF-EXT")) return fail(c, err);
      return page(c, {
        title: get,
        back: [title, at],
        status: 400,
        body: html`<section class="card error" role="alert"><h2>${err.message}</h2><p>${err.fix}</p><p class="muted">Code ${err.code}</p></section>
          <section class="card">${npmForm(kind, hidden(c), typed)}</section>`,
      });
    }
  };

const askClaude = (kind: ExtensionKind, label: string) =>
  `${kind === "theme" ? "My site's theme" : `The ${label} plugin on my site`} has a newer version. Please update it and keep the changes you made, then tell me how to look at it.`;

/** The parts of a page about an update. `action` is where it's sent, with `fields` in the form. */
export function updateParts(
  kind: ExtensionKind,
  { label, from, to, releases, changed, clashes }: ExtensionUpdate,
  action: string,
  fields: Html,
) {
  const { at, page } = words[kind];
  const stuck = clashes.length > 0;
  const form = (text: string, look: string, plain: boolean, ask = "") =>
    html`<form method="post" action="${action}" class="inline" data-busy="Updating…" ${ask ? html`data-confirm="${ask}" data-confirm-action="${text}"` : ""}>${fields}<input type="hidden" name="version" value="${to ?? ""}" />${plain ? html`<input type="hidden" name="plain" value="1" />` : ""}<button class="${look}">${text}</button></form>`;
  const without = form(
    "Update without Claude's changes",
    "",
    true,
    `Use the new version without Claude's changes? The ${kind} as it is now is kept, so you can go back.`,
  );
  return {
    stuck,
    versions: to ? `${from ? `From version ${from} to ${to}` : `The new version is ${to}`}. ` : "",
    news: html`<section class="card"><h2>What's new</h2>
          ${
            releases.length
              ? releases.map(
                  (r) =>
                    html`${releases.length > 1 ? html`<h3>${r.version}</h3>` : ""}<ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                )
              : html`<p>The ${kind} doesn't say what changed.</p>`
          }
        </section>`,
    claudes: stuck
      ? html`<section class="card must-choose"><h2>Claude's changes need a hand</h2>
              <p>Claude changed this ${kind} for you, and those changes can't be combined with the new version
                automatically. This is about ${clashes.length === 1 ? "one file" : `${clashes.length} files`}: ${clashes.map((f, i) => html`${i ? ", " : ""}<code>${f}</code>`)}.</p>
              <h3>To keep Claude's changes</h3>
              <p>Ask Claude to combine them. Copy this into Claude:</p>
              <p class="copy-row"><input readonly value="${askClaude(kind, label)}" aria-label="What to ask Claude" /><button type="button" class="primary" data-copy hidden>Copy</button></p>
              <p class="muted">The result shows up on the <a href="${at}">${page}</a> page, where you can
                look at it and choose <strong>Use this version</strong>.</p>
              <h3>To go on without them</h3>
              <p>Use the new version as it comes. The ${kind} with Claude's changes is kept, so you can go back to it.</p>
            </section>`
      : changed
        ? html`<section class="card">
          <h2>Claude's changes come along</h2>
          <p>Claude changed this ${kind} for you. Those changes and what's new are in different places, so you keep both.</p>
          <div class="actions"><span class="muted">Don't want them?</span> ${without}</div>
          </section>`
        : "",
    button: (text: string) => (stuck ? without : form(text, "primary", false)),
  };
}
