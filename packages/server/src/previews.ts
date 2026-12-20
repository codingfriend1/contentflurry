import { checkToken, problemFor } from "@contentflurry/core";
import type { Hono } from "hono";
import { type Answering, publicHeaders } from "./answers.ts";
import { sendProblem } from "./errors.ts";

const previewCss = `.cf-preview-bar{position:sticky;top:0;z-index:2147483647;display:flex;gap:.75rem;justify-content:center;align-items:center;flex-wrap:wrap;padding:.5rem 1rem;background:#2f6f5e;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center}.cf-preview-bar a{color:#fff;font-weight:600;text-decoration:underline}`;
const escapeAttr = (text: string) =>
  text.replace(
    /[&"<>]/g,
    (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[ch] ?? ch,
  );

/** A signed link to one draft, and who it was made for. */
type Preview = { id: string; by: string; token: string };
const previewHref = ({ id, by, token }: Preview, path: string) =>
  `/_preview/${encodeURIComponent(id)}?${new URLSearchParams({ by, token, path })}`;
// Same-site page links stay in preview; assets (/_theme, /_media …), admin and other sites don't.
const withPreviewBar = (html: string, preview: Preview, path?: string) =>
  html
    .replace(
      /(<a\b[^>]*?\shref=")(\/(?!\/|_|admin\b)[^"]*)"/g,
      (_, start: string, href: string) => {
        const link = previewHref(preview, href.replaceAll("&amp;", "&"));
        return `${start}${link.replaceAll("&", "&amp;")}"`;
      },
    )
    .replace("</head>", '<link rel="stylesheet" href="/_cf/preview.css"></head>')
    .replace(
      /<body([^>]*)>/,
      (m) =>
        `${m}<div class="cf-preview-bar" role="status">You're previewing a draft. Links keep you in preview. <a href="${escapeAttr(path ?? "/")}">Leave preview</a></div>`,
    );

/**
 * Preview mode, at `/_preview/<id>`: a draft shown in place of its published version. Links inside the
 * page keep you in preview, so a draft menu or site setting can be tried on any page of the site.
 */
export function previewPages(app: Hono, { broker, renderer, secret, answers }: Answering): void {
  app.get("/_cf/preview.css", (c) =>
    c.body(previewCss, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  app.get("/_preview/:id", async (c) => {
    const id = c.req.param("id");
    const token = c.req.query("token") ?? "";
    const by = c.req.query("by") ?? "";
    if (!checkToken(secret, "preview", `${id}:${by}`, token) || !broker.mayPreview(by, id)) {
      return sendProblem(
        c,
        problemFor(403, "This preview link has expired or is not valid. Ask for a new one."),
      );
    }
    const asked = c.req.query("path");
    const path = asked?.startsWith("/") && !asked.startsWith("//") ? asked : undefined;
    const result = await renderer.renderPreview(id, path);
    const failed = answers.failure(c, result);
    if (failed) return failed;
    if (result.location?.startsWith("/") && !result.location.startsWith("//")) {
      return c.redirect(previewHref({ id, by, token }, result.location));
    }
    return c.body(
      withPreviewBar(
        answers.withMediaPasses(answers.withOrigin(result.html ?? "", c)),
        { id, by, token },
        path,
      ),
      result.status as 200,
      {
        ...publicHeaders,
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        // Drafts must never be indexed or shared onward.
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
        // Only the admin's own device preview may show a draft in a frame.
        "Content-Security-Policy": `${publicHeaders["Content-Security-Policy"]}; frame-ancestors 'self'`,
      },
    );
  });
}
