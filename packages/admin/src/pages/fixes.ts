import {
  type ContentCheck,
  checkContent,
  covers,
  type Doc,
  gettingInTheWay,
  type LinkStates,
} from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { loadMore } from "../frame.ts";
import { icon, typeWords } from "../html.ts";
import type { Admin } from "../tools.ts";

/** Things worth fixing in what's already live. */
export function fixRoutes(app: Hono, admin: Admin): void {
  const { broker, workTypes, me, options, pluginLabel, page } = admin;
  const { titleOf } = typeWords(broker);

  // The same checks as the Status tab, over everything that's live.
  app.get("/admin/fixes", async (c) => {
    const found: { doc: Doc; title: string; checks: ContentCheck[] }[] = [];
    let looked = 0;
    const states: LinkStates = new Map();
    // shortcut: every live page is read each time, up to this many. Past it, keep results instead.
    const most = 2000;
    for (const [type, def] of workTypes()) {
      if (!def.route) continue;
      const access = broker.fieldAccess(me(), type);
      for (let after = ""; looked < most; ) {
        const docs = broker.find(me(), type, { after, limit: 200 });
        looked += docs.length;
        for (const doc of docs) {
          const checks = checkContent(broker, me(), doc, options.publicUrl, states).filter(
            (k) => gettingInTheWay(k) && (!("field" in k) || covers(access.read, k.field)),
          );
          if (checks.length)
            found.push({ doc, title: titleOf({ ...doc.data, type, slug: doc.slug }), checks });
        }
        after = docs.at(-1)?.id ?? "";
        if (docs.length < 200) break;
        // Let visitors' pages through in between.
        await new Promise((next) => setImmediate(next));
      }
    }
    const step = 50;
    const show = Math.min(Math.max(Number(c.req.query("show")) || step, step), most);
    const line = (checks: ContentCheck[]) => {
      const pictures = checks.filter(
        (k) => k.what === "picture" || k.what === "chosen-picture",
      ).length;
      const headings = checks.filter((k) => k.what === "heading").length;
      return html`<ul class="fixes">
        ${checks.map((k) => (k.what === "link" ? html`<li>“${k.text || k.href}” links to <span class="mono">${k.href}</span>, ${k.leads === "draft" ? "which isn't published" : "which doesn't exist"}</li>` : k.what === "button" ? html`<li>${k.text ? `The button “${k.text}”` : "A button"} has no address</li>` : k.what === "plugin" ? html`<li>${pluginLabel(k.plugin)} is in the text, but that plugin isn't on</li>` : ""))}
        ${pictures ? html`<li>${pictures === 1 ? "A picture has" : `${pictures} pictures have`} no description</li>` : ""}
        ${headings ? html`<li>${headings === 1 ? "A heading skips" : `${headings} headings skip`} a level</li>` : ""}
      </ul>`;
    };
    return page(c, {
      title: "Worth fixing",
      lede: "What gets in a reader's way on the pages that are live now. Links to other sites aren't tested.",
      body: html`${
        found.length
          ? html`<p class="muted">${found.length} of ${looked} live ${looked === 1 ? "page" : "pages"}.</p>
              <ul class="checks card">${found.slice(0, show).map(
                (
                  { doc, title, checks },
                  i,
                ) => html`<li id="f${i + 1}"><div class="grow"><strong>${title}</strong>${line(checks)}
                  ${doc.draftVersionId ? html`<span class="muted">Has changes that aren't published yet, which may fix this.</span>` : ""}</div>
                  <a class="button small" href="/admin/edit/${doc.id}" aria-label="Fix ${title}">Fix</a></li>`,
              )}</ul>
              ${loadMore(`/admin/fixes?show=${show + step}#f${show + 1}`, step, found.length - show)}
              <p class="muted">In the editor, the Status tab shows each one with how to fix it.</p>`
          : html`<section class="card">
            <p class="checks-fine">${icon("Check")} ${looked ? `Nothing to fix on ${looked === 1 ? "your live page" : `your ${looked} live pages`}.` : "Nothing is live yet. Once you publish something, it's checked here."}</p>
            </section>`
      }
        ${looked >= most ? html`<p class="notice">Only the first ${most} pages were checked.</p>` : ""}`,
    });
  });
}
