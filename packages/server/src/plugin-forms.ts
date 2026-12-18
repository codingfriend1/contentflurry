import { randomBytes } from "node:crypto";
import { Counter, problemFor } from "@contentflurry/core";
import type { PluginHost, Visitor, Voter } from "@contentflurry/plugins";
import type { Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { sendProblem } from "./errors.ts";
import { visitorOf } from "./visitors.ts";

/**
 * Forms that plugins put on the site post here, at `/_p/<plugin>/<route>`. Only from the site itself,
 * with a small body, and a few a minute for each visitor. The plugin gets what was typed, and nothing
 * about who typed it.
 *
 * A form in a piece that answers (D-167) says which piece and page it's from. Our own script asks for
 * JSON and puts the answer in the page. Without it, the answer is a page of its own.
 */
export function pluginForms(
  app: Hono,
  options: {
    plugins: PluginHost;
    /** The page a visitor finds at a path, as the one who sent the form. */
    pageAt: (path: string, c: Context) => { id: string; type: string } | null;
    visitor: (c: Context) => Visitor;
    /** The member who's signed in, for plugins that keep things about people (D-211). */
    member?: (c: Context) => { id: string; email: string } | null;
    secure: boolean;
    /** What every page is sent with. */
    headers: Record<string, string>;
  },
): void {
  const { plugins } = options;
  const sent = new Counter(10);
  const asked = new Counter(60);

  /** Which piece a request is about, and what the piece is told about where it is. */
  const pieceOf = (c: Context) => {
    const visitor = options.visitor(c);
    const path = c.req.query("path") ?? null;
    const page = path === null ? null : options.pageAt(path, c);
    return { piece: c.req.query("piece"), at: { path, page, visitor } };
  };

  app.get("/_p/:plugin", async (c) => {
    const name = c.req.param("plugin");
    const { piece, at } = pieceOf(c);
    const key = getCookie(c, voterCookie);
    if (!piece || !key || !plugins.has(name)) return c.notFound();
    const visitor = visitorOf(c);
    if (asked.full(visitor)) return sendProblem(c, problemFor(429));
    asked.add(visitor);
    const html = await plugins.answer(name, piece, at, { key }).catch(() => null);
    return html === null ? c.notFound() : c.json({ html }, 200, privately);
  });

  app.post("/_p/:plugin/:route", async (c) => {
    const name = c.req.param("plugin");
    const route = c.req.param("route");
    const handler = plugins.routeHandler(name, route);
    if (!handler || !plugins.isActive(name)) return c.notFound();
    const inPlace = c.req.header("accept") === "application/json";
    const refuse = (status: 403 | 429, why?: string) => {
      const problem = problemFor(status, why);
      return inPlace
        ? c.json({ problem: problem.detail }, status, privately)
        : sendProblem(c, problem);
    };
    const from = c.req.header("origin") ?? c.req.header("referer") ?? "";
    if (!URL.canParse(from) || new URL(from).host !== c.req.header("host"))
      return refuse(403, "This form must be sent from the site itself.");
    const visitor = `${name}:${visitorOf(c)}`;
    if (sent.full(visitor)) return refuse(429);
    sent.add(visitor);

    const form: Record<string, string> = {};
    for (const [field, value] of Object.entries(await c.req.parseBody()))
      if (typeof value === "string") form[field] = value.slice(0, 5000);
    const { piece, at } = pieceOf(c);
    const known = getCookie(c, voterCookie);
    const voter: Voter = { key: known ?? randomBytes(24).toString("base64url") };
    let answer: { redirect?: unknown; message?: unknown; back?: unknown; show?: unknown };
    let html: string | null = null;
    try {
      answer = ((await plugins.call(
        name,
        handler,
        { route, form, page: at.page, visitor: at.visitor },
        { visitor: true, voter, member: options.member?.(c) ?? null },
      )) ?? {}) as typeof answer;
      if (piece && !answer.message && !answer.redirect)
        html = await plugins.answer(name, piece, at, voter, answer.show);
    } catch {
      const problem = "Sorry, that didn't work. Please try again later.";
      return inPlace
        ? c.json({ problem }, 500, privately)
        : c.html(answerPage(problem, "/"), 500, options.headers);
    }
    // Only once something is stored, so a visitor who presses nothing gets nothing.
    if (voter.voted && !known)
      setCookie(c, voterCookie, voter.key, {
        httpOnly: true,
        secure: options.secure,
        sameSite: "Lax",
        // Pages never get it, so they stay the same for everyone.
        path: "/_p",
        maxAge: 365 * 86_400,
      });
    // A path on this site, or a page of one of the plugin's services that the owner approved.
    if (isPath(answer.redirect) || plugins.redirectsTo(name, answer.redirect))
      return inPlace
        ? c.json({ go: answer.redirect }, 200, privately)
        : c.redirect(answer.redirect, 303);
    const message = typeof answer.message === "string" ? answer.message.slice(0, 500) : "Done.";
    if (inPlace)
      return c.json(
        { html: html ?? `<p role="status">${escapeHtml(message)}</p>`, mine: Boolean(voter.voted) },
        200,
        privately,
      );
    const here = c.req.header("referer") ?? "";
    const came = URL.canParse(here) ? new URL(here).pathname + new URL(here).search : "/";
    const back = [answer.back, at.path, came].find(isPath) ?? "/";
    return c.html(answerPage(message, back, html), 200, options.headers);
  });
}

/** The number a browser keeps once its visitor has pressed something (see Votes in core). */
const voterCookie = "cf_voter";
const privately = { "Cache-Control": "private, no-store" };

const isPath = (v: unknown): v is string => typeof v === "string" && /^\/(?![/\\])/.test(v);

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** A plain page for a plugin's answer. Core writes it, so a plugin can't add markup: `piece` is already safe. */
const answerPage = (message: string, back: string, piece: string | null = null) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(message.slice(0, 80))}</title><link rel="stylesheet" href="/_theme/styles.css"><link rel="stylesheet" href="/_theme/tokens.css"><body><main class="wrap narrow empty">${piece === null ? `<p>${escapeHtml(message)}</p>` : `<div class="cf-answers">${piece}</div>`}<p><a href="${escapeHtml(back)}">Go back</a></p></main></body></html>`;
