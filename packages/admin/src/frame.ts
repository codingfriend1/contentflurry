import { createHash, randomBytes } from "node:crypto";
import {
  ContentFlurryError,
  confirmMinutes,
  isContentFlurryError,
  logoMark,
  PublishStopped,
  toProblem,
} from "@contentflurry/core";
import { videoPlayers } from "@contentflurry/schema/video";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { html, raw } from "hono/html";
import { type Html, icon, initials } from "./html.ts";
import { sessionCookie } from "./login-link.ts";
import { formData } from "./session.ts";
import { adminCss } from "./styles.ts";
import type { Areas, Session } from "./tools.ts";

// In the address, so a new version is never shown with an old copy some cache kept.
const adminCssVersion = createHash("sha256").update(adminCss).digest("hex").slice(0, 10);

export const heldMinutes = 15;

/** A page of the admin. Only `title` and `body` are needed. */
export interface Page {
  /** In the browser's tab, and the heading unless `heading` says something else. */
  title: string;
  /** Longer than the title, or `false` when the body starts with a heading of its own. */
  heading?: Html | string | false;
  /** One or two sentences under the heading. */
  lede?: Html | string;
  /** Where this page came from: what it's called, and its address. */
  back?: readonly [name: string, href: string];
  /** Letters to show in a circle before the heading, for a page about one person. */
  avatar?: string;
  /** Buttons next to the heading. */
  actions?: Html | string;
  body: Html | string;
  /** 200 unless something went wrong. */
  status?: number;
  /** Lets it show other pages in a frame, such as a preview. */
  frames?: boolean;
  /** Another script it needs. */
  script?: "editor" | "passkey" | false;
  /** `false` leaves the menu out. Nobody sees it before they've signed in. */
  menu?: boolean;
}

const pageHead = ({ title, heading = title, lede, back, avatar, actions }: Page) =>
  html`${back ? html`<p class="crumb"><a href="${back[1]}">← ${back[0]}</a></p>` : ""}${
    heading === false
      ? ""
      : html`<div class="page-head${avatar ? " person-head" : ""}">${avatar ? html`<span class="avatar big" aria-hidden="true">${avatar}</span>` : ""}<div>
        <h1>${heading}</h1>${lede ? html`<p class="lede">${lede}</p>` : ""}</div>${actions ?? ""}</div>`
  }`;

/** The button under a list that isn't all shown. It opens the same page with more of it. */
export const loadMore = (href: string, step: number, left: number) =>
  left > 0
    ? html`<p class="pager"><a class="button" data-swap href="${href}">Load ${Math.min(step, left)} more</a></p>`
    : "";

/** What every page has around it, and the pages for when something can't be done. */
export function adminFrame(admin: Session & Areas) {
  const { signedIn, areas, areaOf, subnav, csrf, broker, me, now, options } = admin;

  /** Draw a page: what's around it, its heading, and then what it says it shows. */
  const page = (c: Context, p: Page) => {
    const { title, body, frames, script } = p;
    const known = Boolean(signedIn.getStore());
    const menu = p.menu ?? known;
    const scripts = menu || known;
    return c.html(
      html`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title} · ContentFlurry</title>
    <link rel="stylesheet" href="/admin/admin.css?v=${adminCssVersion}" />
    ${scripts ? html`<script src="/admin/admin.js" defer></script>` : ""}
    ${script ? html`<script src="/admin/${script === "passkey" ? "passkey" : "editor"}.js" defer></script>` : ""}
  </head>
  <body>
    ${
      menu
        ? html`<header class="bar">
      <a class="logo" href="/admin">${raw(logoMark)}ContentFlurry</a>
      ${/* Phones: ☰ slides the sidebar in over the page; a checkbox, so no script is needed. */ ""}
      <input type="checkbox" id="nav-toggle" class="nav-toggle" aria-label="Menu" />
      <label for="nav-toggle" class="hamburger" aria-hidden="true"><span class="burger"></span></label>
      <label for="nav-toggle" class="nav-backdrop" aria-hidden="true"></label>
      ${/* Always drawn, so the menu never moves. Only a browser without scripts hides it. */ ""}
      <button type="button" class="palette-open" data-palette aria-keyshortcuts="Meta+K Control+K"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span><kbd aria-hidden="true">⌘K</kbd></button>
      <nav aria-label="Admin">
        ${areas().map(
          (a) =>
            // Areas are rebuilt on each call, so compare them by label.
            html`<a href="${a.href}" ${a.label === areaOf(c.req.path)?.label ? html`aria-current="page"` : ""}>${icon(a.icon ?? a.label)}${a.label}</a>${a.label === areaOf(c.req.path)?.label ? subnav(c.req.path) : ""}`,
        )}
        <a class="viewsite" href="/" target="_blank" rel="noopener">${icon("View site")}View site</a>
      </nav>
      ${/* Your account menu: a <details>, so it opens without scripts. */ ""}
      ${/* Phones: the avatar goes straight to your account page, where Sign out is. */ ""}
      <a class="me-link" href="/admin/account" ${c.req.path === "/admin/account" ? html`aria-current="page"` : ""}><span class="avatar" aria-hidden="true">${initials(signedIn.getStore()?.name ?? "")}</span><span class="visually-hidden">Your account</span></a>
      <details class="user">
        <summary><span class="avatar" aria-hidden="true">${initials(signedIn.getStore()?.name ?? "")}</span><span class="who">${signedIn.getStore()?.name}</span></summary>
        <div class="user-menu">
          <a href="/admin/account">Your account and passkeys</a>
          ${options.api ? html`<a href="/admin/api">API</a>` : ""}
          <form method="post" action="/admin/logout">${hidden(c)}<button class="link">Sign out</button></form>
        </div>
      </details>
    </header>`
        : ""
    }
    <main>${pageHead(p)}${body}</main>
  </body>
</html>`,
      (p.status ?? 200) as 200,
      {
        "Content-Security-Policy": `default-src 'none'; style-src 'self'; img-src 'self' https: data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'${frames ? "; frame-src 'self' https:" : script === "editor" ? `; frame-src ${videoPlayers}` : ""}${script || scripts ? "; script-src 'self'; connect-src 'self'" : ""}`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    );
  };

  const hidden = (c: Context) => html`<input type="hidden" name="_csrf" value="${csrf(c)}" />`;
  const button = (c: Context, action: string, text: string, kind = "", confirm = "") =>
    html`<form method="post" action="${action}" class="inline">${hidden(c)}<button class="${kind}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button></form>`;

  // Asks for a passkey, then sends the same form again, so nothing has to be filled in twice.
  // `action` sends a different form instead, when part of the work is already saved.
  // `hold` is for forms with a key or password in them: what was typed waits in memory here, so it
  // isn't sent back to the browser. It's for this session and this form, works once, and is forgotten
  // after a while.
  const held = new Map<string, { session: string; path: string; body: unknown }>();
  const holdForm = (c: Context, body: unknown = formData(c)) => {
    const session = broker.sessions.name(getCookie(c, sessionCookie) ?? "");
    for (const [id, h] of held) if (h.session === session) held.delete(id);
    const id = randomBytes(32).toString("base64url");
    held.set(id, { session, path: c.req.path, body });
    setTimeout(() => held.delete(id), heldMinutes * 60_000).unref();
    return id;
  };
  const takeHeld = (c: Context, id: string) => {
    const found = held.get(id);
    if (
      !found ||
      found.path !== c.req.path ||
      found.session !== broker.sessions.name(getCookie(c, sessionCookie) ?? "")
    )
      return null;
    held.delete(id);
    return found.body;
  };
  const confirmFirst = (
    c: Context,
    err: ContentFlurryError,
    { action, hold = false }: { action?: string; hold?: boolean } = {},
  ) => {
    const url = new URL(action ?? c.req.url, c.req.url);
    const canConfirm = broker.passkeys.find(me()).length > 0;
    const fields = action
      ? []
      : hold
        ? canConfirm
          ? [["_held", holdForm(c)] as const]
          : []
        : // A page that was only opened has no form to send again.
          Object.entries(formData(c) ?? {}).flatMap(([name, value]) =>
            name === "_csrf" ? [] : [value].flat().map((v) => [name, v] as const),
          );
    return page(c, {
      title: "Confirm it's you",
      heading: false,
      status: 403,
      script: "passkey",
      body: html`<section class="card narrow" data-passkey-area>
        <h1>Confirm it's you</h1>
        <p>${err.message} This keeps your site safe if someone gets hold of a browser you're signed in on.</p>
        ${
          canConfirm
            ? html`<form method="post" action="${url.pathname}${url.search}" id="confirm-first">
                ${hidden(c)}
                ${fields.map(([name, value]) => (typeof value === "string" ? html`<input type="hidden" name="${name}" value="${value}" />` : ""))}
              </form>
              <p><button class="primary" data-passkey-signin="confirm" data-csrf="${csrf(c)}" data-then="confirm-first" hidden>Confirm with a passkey</button></p>
              <p class="muted">${hold ? `What you filled in is kept for ${heldMinutes} minutes, and saved once you confirm. ` : ""}You won't be asked again for ${confirmMinutes} minutes.</p>`
            : html`<p>You have no passkey yet.
              Sign in again with a new sign-in link, then come back within ${confirmMinutes} minutes. Add a passkey on <a href="/admin/account">Your account</a> so this takes one touch next time.</p>
              <p class="muted">Site owner: run <code>contentflurry setup-link</code> where your site runs, or ask Claude to “open the ContentFlurry admin”.</p>`
        }
        <p class="muted" data-passkey-status role="status"></p>
        <p><a href="/admin">Cancel</a></p>
      </section>`,
    });
  };

  /** A rule isn't met, or a plugin has a warning to read first. What was written is safe in the draft. */
  const stopped = (c: Context, err: PublishStopped) => {
    return page(c, {
      title: "Not published yet",
      heading: false,
      status: 409,
      body: html`<section class="card narrow" role="alert">
        <h1>“${err.title}” isn't published yet</h1>
        ${err.unmet.length ? html`<p>Your site asks for this before anything goes live:</p><ul>${err.unmet.map((u) => html`<li>${u.fix}</li>`)}</ul>` : ""}
        ${err.verdicts.map((s) => html`<p>The <strong>${s.plugin}</strong> plugin says:</p><ul>${s.reasons.map((r) => html`<li>${r}</li>`)}</ul>`)}
        <p class="muted">It's saved as a draft. Nothing on your site changed.</p>
        <div class="actions"><a class="button primary" href="/admin/edit/${err.id}">Fix it</a>
        ${err.final ? "" : html`<form method="post" action="/admin/publish/${err.id}" class="inline">${hidden(c)}<button name="anyway" value="1">Publish anyway</button></form>`}</div>
        ${
          err.final
            ? broker.rules.mayChange(me())
              ? html`<p class="muted">Is a rule too strict? <a href="/admin/rules">Change what's asked for</a></p>`
              : html`<p class="muted">Is a rule too strict? Someone who manages the site can change it.</p>`
            : ""
        }
      </section>`,
    });
  };
  const fail = (c: Context, err: unknown, { hold = false } = {}) => {
    if (!isContentFlurryError(err)) throw err;
    if (err.code === "CF-AUTH008") return confirmFirst(c, err, { hold });
    if (err instanceof PublishStopped) return stopped(c, err);
    const p = toProblem(err);
    return page(c, {
      title: p.title,
      heading: false,
      status: p.status,
      body: html`<section class="card error" role="alert">
        <p class="eyebrow">${p.title}</p>
        <h1>${p.detail}</h1>
        <p>${p.fix}</p>
        <p class="muted">Code ${p.code}</p>
        <p><a href="/admin">Back to the admin</a></p>
      </section>`,
    });
  };

  /** Said before a form is filled in, not after it's sent. */
  const notFor = (c: Context, action: string, permission: string) =>
    fail(c, new ContentFlurryError("CF-AUTH001", { principal: me().name, action, permission }));

  const csv = (c: Context, name: string, rows: string[][]) => {
    // Quote every cell, and defuse cells a spreadsheet would run as a formula.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;
    return c.body(rows.map((r) => r.map(cell).join(",")).join("\r\n"), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${new Date(now()).toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    });
  };

  return { page, takeHeld, hidden, button, csv, fail, notFor, confirmFirst, holdForm };
}
