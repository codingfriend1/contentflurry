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
import { icon } from "../html.ts";
import type { Admin } from "../tools.ts";

/** Things worth fixing in what's already live. */
export function fixRoutes(app: Hono, admin: Admin): void {
  const { broker, workTypes, me, options, fail, pluginLabel, page } = admin;

  // The same checks as the Publish tab, over everything that's live.
  app.get("/admin/fixes", async (c) => {
    const found: { doc: Doc; checks: ContentCheck[] }[] = [];
    let looked = 0;
    const states: LinkStates = new Map();
    const titleOf = (doc: Doc) =>
      String(doc.data[broker.types[doc.type]?.title ?? "title"] ?? doc.slug ?? "") || "Untitled";
    // shortcut: every live page is read each time, up to this many. Past it, keep results instead.
    const most = 2000;
    try {
      for (const [type, def] of workTypes()) {
        if (!def.route) continue;
        const access = broker.fieldAccess(me(), { type });
        for (let after = ""; looked < most; ) {
          const docs = broker.query(me(), type, { after, limit: 200 });
          looked += docs.length;
          for (const doc of docs) {
            const checks = checkContent(broker, me(), doc, options.publicUrl, states).filter(
              (k) => gettingInTheWay(k) && (!("field" in k) || covers(access.read, k.field)),
            );
            if (checks.length) found.push({ doc, checks });
          }
          after = docs.at(-1)?.id ?? "";
          if (docs.length < 200) break;
          // Let visitors' pages through in between.
          await new Promise((next) => setImmediate(next));
        }
      }
    } catch (err) {
      return fail(c, err);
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
    return page(
      c,
      "Worth fixing",
      html`<div class="page-head"><div><h1>Worth fixing</h1>
          <p class="lede">What gets in a reader's way on the pages that are live now. Links to other sites aren't tested.</p></div></div>
        ${
          found.length
            ? html`<p class="muted">${found.length} of ${looked} live ${looked === 1 ? "page" : "pages"}.</p>
              <ul class="checks card">${found.slice(0, show).map(
                (
                  { doc, checks },
                  i,
                ) => html`<li id="f${i + 1}"><div class="grow"><strong>${titleOf(doc)}</strong>${line(checks)}
                  ${doc.draftVersionId ? html`<span class="muted">Has changes that aren't published yet, which may fix this.</span>` : ""}</div>
                  <a class="button small" href="/admin/edit/${doc.id}" aria-label="Fix ${titleOf(doc)}">Fix</a></li>`,
              )}</ul>
              ${found.length > show ? html`<p class="pager"><a class="button" data-swap href="/admin/fixes?show=${show + step}#f${show + 1}">Load ${Math.min(step, found.length - show)} more</a></p>` : ""}
              <p class="muted">In the editor, the Publish tab shows each one with how to fix it.</p>`
            : html`<section class="card"><p class="checks-fine">${icon("Check")} ${looked ? `Nothing to fix on ${looked === 1 ? "your live page" : `your ${looked} live pages`}.` : "Nothing is live yet. Once you publish something, it's checked here."}</p></section>`
        }
        ${looked >= most ? html`<p class="notice">Only the first ${most} pages were checked.</p>` : ""}`,
    );
  });
}
