import { isContentFlurryError } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
/**
 * Letting Cloudflare keep copies of pages (D-129). First the two values it needs, then the rule that
 * switches it on, then a look at the site from outside to see that it works.
 */
import type { Html } from "../html.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

const pages = {
  zone: "https://dash.cloudflare.com/?to=/:account/:zone",
  tokens: "https://dash.cloudflare.com/profile/api-tokens",
  rules: "https://dash.cloudflare.com/?to=/:account/:zone/caching/cache-rules",
  dns: "https://dash.cloudflare.com/?to=/:account/:zone/dns/records",
};
const out = (href: string, text: string) =>
  html`<a href="${href}" target="_blank" rel="noreferrer">${text}<span class="visually-hidden"> (opens in a new tab)</span></a>`;
const step = (n: number, title: string, body: Html) =>
  html`<section class="card setup-step"><h2><span>${n}</span> ${title}</h2>${body}</section>`;

/** Pages for people who are signed in never come from a copy, and neither does anything private. */
const cdnRule = (host: string): string =>
  `(http.host eq "${host}" and not http.cookie contains "cf_member=" and not http.cookie contains "cf_session=" and not starts_with(http.request.uri.path, "/admin") and not starts_with(http.request.uri.path, "/account"))`;

const cdnIntro = html`<div class="page-head"><div><h1>Cloudflare</h1>
    <p class="lede">If your site already goes through Cloudflare, it can keep copies of your pages near your visitors.</p></div></div>
  <section class="card"><h2>What it adds</h2>
    <ul><li>Pages open faster for people far from your server.</li>
    <li>A sudden crowd mostly reaches Cloudflare, not your server.</li>
    <li>When you change something, your site tells Cloudflare, and only the pages it touches are fetched again.</li></ul>
    <p class="muted">Cloudflare's free plan is enough. Drafts, your admin and pages for signed-in members are never kept there. <a href="https://contentflurry.com/guides/publish-and-host#let-cloudflare-keep-your-pages">Read the guide</a></p>
    <div class="actions"><a class="button primary" href="/admin/cdn/edit">Set it up</a></div></section>`;

function cdnForm(view: {
  zone: string;
  saved: boolean;
  problem?: string | undefined;
  hidden: Html;
}): Html {
  return html`<p class="crumb"><a href="/admin/cdn">← Cloudflare</a></p>
    <div class="page-head"><div><h1>${view.saved ? "Change Cloudflare" : "Set up Cloudflare"}</h1>
      <p class="lede">Keep this page open next to Cloudflare. Nothing is saved until we've tried it and it works.</p></div></div>
    ${view.problem ? html`<section class="card storage-problem" role="alert"><h2>Not saved yet</h2><p>${view.problem}</p></section>` : ""}
    <form method="post" action="/admin/cdn" class="storage-form" data-busy="Trying it…">${view.hidden}
      ${step(
        1,
        "Copy your website's Zone ID",
        html`<ol><li>Open ${out(pages.zone, "your website in Cloudflare")}. If it asks, pick the account and website first.</li>
          <li>On the <strong>Overview</strong> page, look for <strong>API</strong> near the bottom of the right side, and copy the <strong>Zone ID</strong>. It isn't the Account ID below it.</li></ol>
          <div class="field"><label for="cdn-zone">Zone ID</label>
            <input id="cdn-zone" name="zone" required maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false" value="${view.zone}" data-length="32" aria-describedby="cdn-zone-help" />
            <p class="muted" id="cdn-zone-help">32 characters.</p></div>`,
      )}
      ${step(
        2,
        "Make a token that can only clear copies",
        html`<ol><li>Open ${out(pages.tokens, "API Tokens in Cloudflare")}, choose <strong>Create Token</strong>, then <strong>Create Custom Token</strong>.</li>
          <li>Under <strong>Permissions</strong>, choose <strong>Zone</strong>, <strong>Cache Purge</strong> and <strong>Purge</strong>.</li>
          <li>Under <strong>Zone Resources</strong>, choose <strong>Include</strong>, <strong>Specific zone</strong> and your website.</li>
          <li>Choose <strong>Continue to summary</strong>, then <strong>Create Token</strong>. It's shown only once, so copy it now.</li></ol>
          <div class="field"><label for="cdn-token">Token</label>
            <input id="cdn-token" name="token" type="password" ${view.saved ? "" : "required"} maxlength="300" autocomplete="new-password" placeholder="${view.saved ? "Saved. Paste one only to change it" : ""}" aria-describedby="cdn-token-help" />
            <p class="muted" id="cdn-token-help">It's stored locked, and never shown again. All it can do is clear copies of this website.</p></div>`,
      )}
      <div class="actions"><button class="primary">Try it and save</button><a class="button quiet" href="/admin/cdn">Cancel</a></div></form>`;
}

const looks: Record<string, { good?: boolean; title: string; body: (host: string) => Html }> = {
  keeps: {
    good: true,
    title: "It works",
    body: () =>
      html`<p>We opened your home page the way a visitor does. Cloudflare answered with its own copy, and it doesn't do that for people who are signed in.</p>`,
  },
  "not-in-front": {
    title: "Your site doesn't go through Cloudflare yet",
    body: (host) =>
      html`<p>Open ${out(pages.dns, "your DNS records in Cloudflare")}, find the one for ${host} and turn on <strong>Proxied</strong>, the orange cloud. It can take a few minutes. Then check again.</p>`,
  },
  "no-rule": {
    title: "Cloudflare doesn't use the rule yet",
    body: () =>
      html`<p>Open ${out(pages.rules, "Cache Rules in Cloudflare")}. The rule has to be there and turned on, and the expression has to be the whole text below. Then check again.</p>`,
  },
  "not-kept": {
    title: "Cloudflare uses the rule, but keeps nothing",
    body: () =>
      html`<p>In the rule, <strong>Cache eligibility</strong> has to be <strong>Eligible for cache</strong>, and <strong>Edge TTL</strong> the choice that uses the cache-control header. If you've just changed it, wait a minute and check again.</p>`,
  },
  "members-too": {
    title: "The rule also covers people who are signed in",
    body: () =>
      html`<p>They would see your site as if they weren't signed in. Nothing private is shown to anyone. Open ${out(pages.rules, "Cache Rules in Cloudflare")} and replace the rule's expression with the whole text below. Then check again.</p>`,
  },
};

function cdnPage(view: {
  host: string;
  problem: string | null;
  look?: string | undefined;
  hidden: Html;
  off: Html;
}): Html {
  const look = view.look ? looks[view.look] : undefined;
  return html`<div class="page-head"><div><h1>Cloudflare ${view.problem ? html`<span class="badge low">Not working</span>` : ""}</h1>
      <p class="lede">Your site tells Cloudflare which pages changed. It may keep the rest for up to an hour.</p></div>
      <form method="post" action="/admin/cdn/check" data-busy="Looking at your site from outside…">${view.hidden}<button class="${look?.good ? "" : "primary"}">Check it</button></form></div>
    ${
      view.problem
        ? html`<section class="card error" role="alert"><h2>We couldn't tell Cloudflare about a change</h2><p>${view.problem}.</p>
            <p class="muted">We keep trying. Until it works, visitors may see a page as it was up to an hour ago.</p>
            <div class="actions"><a class="button primary" href="/admin/cdn/edit">Change the settings</a></div></section>`
        : ""
    }
    ${look ? html`<section class="card ${look.good ? "" : "storage-problem"}" role="${look.good ? "status" : "alert"}"><h2>${look.title}</h2>${look.body(view.host)}</section>` : ""}
    <section class="card setup-step"><h2>The rule that switches it on</h2>
      <p>Cloudflare keeps pages only once it has this rule. You make it once.</p>
      <ol><li>Open ${out(pages.rules, "Cache Rules in Cloudflare")} and choose <strong>Create rule</strong>. Give it any name, such as ContentFlurry.</li>
        <li>Choose <strong>Custom filter expression</strong>, then <strong>Edit expression</strong>, and paste this:
          <div class="copy-row"><textarea readonly class="mono" rows="4" aria-label="The rule's expression">${cdnRule(view.host)}</textarea><button type="button" data-copy hidden>Copy</button></div></li>
        <li>Under <strong>Cache eligibility</strong>, choose <strong>Eligible for cache</strong>.</li>
        <li>Add <strong>Edge TTL</strong>, and choose <strong>Use cache-control header if present, bypass cache if not</strong>.</li>
        <li>Add <strong>Browser TTL</strong>, and choose <strong>Respect origin TTL</strong>.</li>
        <li>Choose <strong>Deploy</strong>, then come back and choose <strong>Check it</strong>.</li></ol></section>
    <section class="card"><h2>Other things you can do</h2>
      <div class="actions"><form method="post" action="/admin/cdn/clear" class="inline">${view.hidden}<button>Clear every copy</button></form><a class="button" href="/admin/cdn/edit">Change the settings</a>${view.off}</div>
      <p class="muted">You don't need to clear copies after a change. It's there in case a page ever looks old.</p></section>`;
}

/** Copies of pages kept by Cloudflare. */
export function cdnRoutes(app: Hono, admin: Admin): void {
  const { page, originOf, broker, me, hidden, button, options, fail, secret, confirmFirst } = admin;

  // Cloudflare: copies of pages near visitors (D-129).
  const showCdn = (c: Context, look?: string) =>
    page(
      c,
      "Cloudflare",
      cdnPage({
        host: new URL(originOf(c)).host,
        problem: broker.cdn(me())?.problem ?? null,
        look,
        hidden: hidden(c),
        off: button(
          c,
          "/admin/cdn/off",
          "Turn it off",
          "danger",
          "Turn it off? Every copy Cloudflare has is cleared, and the saved token is deleted from your site.",
        ),
      }),
    );
  app.get("/admin/cdn", (c) => {
    if (!options.cdn) return c.notFound();
    try {
      return broker.cdn(me()) ? showCdn(c) : page(c, "Cloudflare", cdnIntro);
    } catch (err) {
      return fail(c, err);
    }
  });
  const editCdn = (c: Context, problem?: string, zone?: string) => {
    if (!options.cdn) return c.notFound();
    try {
      broker.mayChangeCdn(me());
      const now = broker.cdn(me());
      return page(
        c,
        "Set up Cloudflare",
        cdnForm({
          zone: zone ?? now?.zone ?? "",
          saved: now !== null,
          problem,
          hidden: hidden(c),
        }),
        problem ? 400 : 200,
      );
    } catch (err) {
      return fail(c, err);
    }
  };
  app.get("/admin/cdn/edit", (c) => editCdn(c));
  app.post("/admin/cdn/edit", (c) => editCdn(c));
  app.post("/admin/cdn", async (c) => {
    if (!options.cdn) return c.notFound();
    const body = formData(c);
    const typed = { zone: String(body.zone ?? ""), token: String(body.token ?? "") };
    try {
      const account = broker.cdnToTry(me(), secret, typed);
      const problem = await options.cdn.clear(account);
      if (problem) return editCdn(c, `${problem}.`, typed.zone);
      broker.saveCdn(me(), secret, account);
      return c.redirect("/admin/cdn", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-CDN001")
        return editCdn(c, err.message, typed.zone);
      return fail(c, err);
    }
  });
  app.post("/admin/cdn/:action", async (c) => {
    const { cdn } = options;
    if (!cdn) return c.notFound();
    try {
      if (!broker.cdn(me())) return c.redirect("/admin/cdn", 303);
      const action = c.req.param("action");
      if (action === "check") {
        const look = await cdn.look(`${originOf(c)}/`);
        return look.problem
          ? page(
              c,
              "Cloudflare",
              html`<p class="crumb"><a href="/admin/cdn">← Cloudflare</a></p><section class="card error" role="alert"><h1>We couldn't open your site from outside</h1><p>${look.problem}.</p>
                <p>We tried ${originOf(c)}. This works only once your site is online, at the address visitors use.</p></section>`,
              400,
            )
          : showCdn(c, look.found);
      }
      if (action !== "off" && action !== "clear") return c.notFound();
      // It reads the token at once. With the settings gone before it asks, no page is kept after that.
      const clearing = cdn.clear();
      if (action === "off") broker.removeCdn(me());
      const problem = await clearing;
      const title = action === "off" ? "Cloudflare is off" : "Every copy was cleared";
      return page(
        c,
        "Cloudflare",
        html`<p class="crumb"><a href="/admin/cdn">← Cloudflare</a></p><section class="card" role="status"><h1>${problem && action === "clear" ? "The copies weren't cleared" : title}</h1>
          ${
            problem
              ? html`<p>${problem}. Copies that Cloudflare already has are gone within an hour by themselves.</p>`
              : action === "off"
                ? html`<p>Visitors get every page from your own server again. You can delete the rule and the token in Cloudflare.</p>`
                : html`<p>The next visitor to each page gets it fresh from your server.</p>`
          }</section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
}
