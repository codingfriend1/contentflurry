import { randomBytes } from "node:crypto";
import { problemFor } from "@contentflurry/errors";
import { Limit } from "@contentflurry/limits";
import type { PluginHost, Visitor, Voter } from "@contentflurry/plugins";
import { type Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { sendProblem } from "../middleware/errors.ts";
import { visitorOf } from "../middleware/visitors.ts";

/**
 * Forms that plugins put on the site post here, at `/_p/<plugin>/<action>`. Only from the site itself,
 * with a small body, and a few a minute for each visitor. The plugin gets what was typed, and nothing
 * about who typed it.
 *
 * A form in a widget that answers (D-167) says which widget and page it's from. Our own script asks for
 * JSON and puts the answer in the page. Without it, the answer is a page of its own.
 */
export function pluginForms(options: {
  plugins: PluginHost;
  /** The page a visitor finds at a path, as the one who sent the form. */
  pageAt: (path: string, c: Context) => { id: string; type: string } | null;
  visitor: (c: Context) => Visitor;
  /** The member who's signed in, for plugins that keep things about people (D-211). */
  member?: (c: Context) => { id: string; email: string } | null;
  secure: boolean;
  /** What every page is sent with. */
  headers: Record<string, string>;
}): Hono {
  const app = new Hono();
  const { plugins } = options;
  const sent = new Limit({ most: 10 });
  const asked = new Limit({ most: 60 });

  /** Which widget a request is about, and what it's told about where it is. */
  const widgetOf = (c: Context) => {
    const visitor = options.visitor(c);
    const path = c.req.query("path") ?? null;
    const doc = path === null ? null : options.pageAt(path, c);
    return { widget: c.req.query("widget"), at: { path, doc, visitor } };
  };

  app.get("/_p/:plugin", async (c) => {
    const name = c.req.param("plugin");
    const { widget, at } = widgetOf(c);
    const key = getCookie(c, voterCookie);
    const member = options.member?.(c) ?? null;
    if (!widget || (!key && !member) || !plugins.has(name)) return c.notFound();
    const visitor = visitorOf(c);
    if (asked.full(visitor)) return sendProblem(c, problemFor(429));
    asked.add(visitor);
    const who = { voter: { key: key ?? newKey(), place: placeOf(c) }, member };
    const html = await plugins.widgets.answer(name, widget, at, who).catch(() => null);
    return html === null ? c.notFound() : c.json({ html }, 200, privately);
  });

  app.post("/_p/:plugin/:action", async (c) => {
    const name = c.req.param("plugin");
    const action = c.req.param("action");
    const handler = plugins.forms.get(name, action);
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
    const { widget, at } = widgetOf(c);
    const known = getCookie(c, voterCookie);
    const voter: Voter = { key: known ?? newKey(), place: placeOf(c) };
    const member = options.member?.(c) ?? null;
    let answer: { redirect?: unknown; message?: unknown; back?: unknown; show?: unknown };
    let html: string | null = null;
    try {
      answer = ((await plugins.call(
        name,
        handler,
        { ...at, req: { form } },
        { visitor: true, voter, member },
      )) ?? {}) as typeof answer;
      if (widget && !answer.message && !answer.redirect)
        html = await plugins.widgets.answer(name, widget, at, { voter, member }, answer.show);
    } catch {
      const problem = "Sorry, that didn't work. Please try again later.";
      return inPlace
        ? c.json({ problem }, 500, privately)
        : c.html(answerPage(problem, "/"), 500, options.headers);
    }
    // Only once something is stored, so a visitor who presses nothing gets nothing.
    if (voter.keep && !known)
      setCookie(c, voterCookie, voter.key, {
        httpOnly: true,
        secure: options.secure,
        sameSite: "Lax",
        // Pages never get it, so they stay the same for everyone.
        path: "/_p",
        maxAge: 365 * 86_400,
      });
    // A path on this site, or a page of one of the plugin's services that the owner approved.
    if (isPath(answer.redirect) || plugins.forms.mayRedirect(name, answer.redirect))
      return inPlace
        ? c.json({ go: answer.redirect }, 200, privately)
        : c.redirect(answer.redirect, 303);
    const message = typeof answer.message === "string" ? answer.message.slice(0, 500) : "Done.";
    if (inPlace)
      return c.json(
        { html: html ?? `<p role="status">${escapeHtml(message)}</p>`, mine: Boolean(voter.mine) },
        200,
        privately,
      );
    const here = c.req.header("referer") ?? "";
    const came = URL.canParse(here) ? new URL(here).pathname + new URL(here).search : "/";
    const back = [answer.back, at.path, came].find(isPath) ?? "/";
    return c.html(answerPage(message, back, html), 200, options.headers);
  });
  return app;
}

/** The number a browser keeps once its visitor has pressed something (see Insights in core). */
const voterCookie = "cf_voter";
/** For what counts once a day. Only what's made from it is stored, until the next day. */
const placeOf = (c: Context) => `${visitorOf(c)}\n${c.req.header("user-agent") ?? ""}`;
const newKey = () => randomBytes(24).toString("base64url");
const privately = { "Cache-Control": "private, no-store" };

const isPath = (v: unknown): v is string => typeof v === "string" && /^\/(?![/\\])/.test(v);

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** A plain page for a plugin's answer. Core writes it, so a plugin can't add markup: `widget` is already safe. */
const answerPage = (message: string, back: string, widget: string | null = null) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(message.slice(0, 80))}</title><link rel="stylesheet" href="/_theme/styles.css"><link rel="stylesheet" href="/_theme/tokens.css"><body><main class="wrap narrow empty">${widget === null ? `<p>${escapeHtml(message)}</p>` : `<div class="cf-answers">${widget}</div>`}<p><a href="${escapeHtml(back)}">Go back</a></p></main></body></html>`;
