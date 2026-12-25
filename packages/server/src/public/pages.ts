import { createHash } from "node:crypto";
import type { Broker, Doc, Principal } from "@contentflurry/core";
import { Hono } from "hono";
import { html as page } from "hono/html";
import { cdnSeconds } from "../background/cdn.ts";
import { plainPage } from "../members/plain-page.ts";
import { type Answering, publicHeaders } from "../middleware/answers.ts";

/** How long a network in front of the site may keep a page for everyone (D-203). */
const sharedSeconds = 60;
/**
 * The page at an address, for someone who works here and may see all of it. Also at its old address,
 * or with a slash too many, since a visitor's answer doesn't lead to a page for the team.
 */
function lookAt(broker: Broker, person: Principal, path: string): Doc | null {
  const bare = path.replace(/\/+$/, "");
  try {
    for (const at of new Set([path, bare, `${bare}/`])) {
      let match = broker.paths.resolve(person, at);
      if (match.kind === "redirect") match = broker.paths.resolve(person, match.to);
      if (match.kind === "document")
        return broker.previews.shows(person, match.doc.id) ? match.doc : null;
    }
  } catch {
    // Their role doesn't let them read this kind of content.
  }
  return null;
}

/** Search, and every page of the site. Last, since it answers whatever is left. */
export function sitePages({ broker, renderer, who, answers }: Answering): Hono {
  const app = new Hono();
  app.get("/search", async (c) => {
    const member = who.groups(c);
    const result = await renderer.renderSearch(
      c.req.query("q") ?? "",
      Number(c.req.query("show")) || undefined,
      undefined,
      member,
    );
    const failed = answers.failure(c, result);
    if (failed) return failed;
    return c.body(answers.withOrigin(result.html ?? "", c), result.status as 200, {
      ...answers.pageHeaders(member),
      // Result pages are endless and thin; search engines should index the articles instead.
      "X-Robots-Tag": "noindex",
    });
  });
  app.get("*", async (c) => {
    const url = new URL(c.req.url);
    // WordPress searched at /?s=words; send old links and bookmarks to the search page.
    const wpSearch = url.pathname === "/" ? url.searchParams.get("s") : null;
    if (wpSearch !== null) return c.redirect(`/search?q=${encodeURIComponent(wpSearch)}`, 301);
    let forMember = who.groups(c);
    const changes = renderer.kept.changes;
    const address = url.pathname + url.search;
    let result = await renderer.render(address, undefined, forMember);
    if (result.status === 404) {
      // People who work on the site can open what visitors can't.
      const person = who.team(c);
      const doc = person && lookAt(broker, person, url.pathname);
      if (doc?.audience === "team") {
        const shown = await renderer.renderForTeam(doc, url.search);
        return (
          answers.failure(c, shown) ??
          c.body(
            answers.withMediaPasses(answers.withOrigin(shown.html ?? "", c)),
            shown.status as 200,
            {
              ...answers.pageHeaders(true),
              "X-Robots-Tag": "noindex",
            },
          )
        );
      }
      if (doc?.audience === "members") {
        forMember = doc.group ? [doc.group] : [];
        result = await renderer.render(address, undefined, forMember);
      } else if (result.private && forMember) {
        // Signed in, but not in the group it's kept for.
        c.header("Cache-Control", "private, no-store");
        c.header("X-Robots-Tag", "noindex");
        const kept = broker.paths.groupAt(url.pathname);
        const group = kept ? broker.groups.get(kept) : null;
        return plainPage(c, {
          siteName: renderer.site.words().title,
          title: group ? `For ${group.label}` : "For members",
          css: "/account/style.css",
          status: 403,
          body: page`<h1>${group ? `This page is for ${group.label}` : "This page isn't open to you"}</h1>
            ${group?.join ? page`<p><a class="button" href="${group.join}">How to join</a></p>` : page`<p class="soft">Ask whoever runs the site.</p>`}`,
        });
      } else if (result.private && who.hasMembers()) {
        c.header("Cache-Control", "private, no-store");
        c.header("X-Robots-Tag", "noindex");
        const next = encodeURIComponent(url.pathname + url.search);
        return c.redirect(`/account/sign-in?next=${next}`, 303);
      }
    }
    const failed = answers.failure(c, result);
    if (failed) return failed;
    if (result.location) {
      // Search engines still take a 301 as moved for good, but a browser asks again within the hour,
      // since the owner can change addresses again, and without this it would keep it forever.
      c.header("Cache-Control", "public, max-age=3600");
      return c.redirect(result.location, result.status as 301);
    }
    // At an address without a page, someone who works here may find one for the team.
    const kept =
      forMember || result.status === 404
        ? {}
        : answers.keptByCdn(
            result.tags,
            renderer.kept.mayKeep(result, changes, cdnSeconds),
            // Anything on the site can matter to a part that's drawn again.
            Boolean(result.fresh),
          );
    const html = answers.withOrigin(result.html ?? "", c);
    // A page for everyone is the same for whoever asks, signed in or not, so a network in front of
    // the site may keep it a minute, and a browser asks whether it changed (D-203). Cloudflare, when
    // it's set up, is told of each change instead.
    const shared = !forMember && result.status === 200 && !Object.keys(kept).length;
    if (!shared)
      return c.body(html, result.status as 200, { ...kept, ...answers.pageHeaders(forMember) });
    const tag = `"${createHash("sha256").update(html).digest("base64url").slice(0, 27)}"`;
    const headers = {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": `public, max-age=0, s-maxage=${sharedSeconds}`,
      ETag: tag,
    };
    const asked = c.req.header("if-none-match") ?? "";
    if (asked.split(",").some((t) => t.trim().replace(/^W\//, "") === tag))
      return c.body(null, 304, headers);
    return c.body(html, 200, headers);
  });
  return app;
}
