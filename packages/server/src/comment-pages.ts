import { randomBytes } from "node:crypto";
import {
  type Broker,
  type ContentFlurryError,
  commentLength,
  commentNameLength,
  isContentFlurryError,
  type MemberSession,
} from "@contentflurry/core";
import type { Context, Hono, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";

type Html = ReturnType<typeof html>;
type Answer = Response | Promise<Response>;
type Wrapped = (c: Context, next: Next) => Answer | Promise<void>;

export const heldCookie = "cf_member_comment";
const heldMinutes = 30;
/** The most comments held at once, so nobody can fill the memory. The oldest make way. */
const mostHeld = 2000;

interface Held {
  on: string;
  to: string;
  name: string;
  text: string;
  until: number;
}

/** Where a comment is written, as the address of its page. */
export const commentAddress = (on: string, to = "") =>
  `/account/comment?${new URLSearchParams({ on, ...(to ? { to } : {}) })}`;

/**
 * Writing a comment (D-137). The form under a page posts here. Someone who isn't signed in confirms
 * their email address first, and what they wrote waits in memory, never in the database: until then
 * nobody has said that they want it kept.
 */
export function commentPages(
  app: Hono,
  tools: {
    broker: Broker;
    page: (
      c: Context,
      title: string,
      body: Html | Html[],
      extra?: { status?: number; wide?: boolean },
    ) => Answer;
    oops: (err: unknown) => Html;
    on: (handler: (c: Context) => Answer) => Wrapped;
    form: (handler: (c: Context, body: Record<string, string>) => Answer) => Wrapped;
    change: (
      at: string,
      handler: (c: Context, s: MemberSession, body: Record<string, string>) => Answer,
      sure?: boolean,
    ) => Wrapped;
    hidden: (s: MemberSession) => Html;
    mine: (handler: (c: Context, s: MemberSession) => Answer) => Wrapped;
    sessionOf: (c: Context) => MemberSession | null;
    tokenOf: (c: Context) => string;
    toSignIn: (c: Context, next: string) => Response;
    cookie: (maxAge: number, path?: string) => Parameters<typeof setCookie>[3];
    flush: () => void;
  },
): void {
  const { broker, page, oops, on, form, change, hidden, mine, sessionOf, tokenOf, toSignIn } =
    tools;
  const comments = broker.comments;
  const held = new Map<string, Held>();

  const hold = (c: Context, what: Omit<Held, "until">) => {
    const now = Date.now();
    for (const [key, h] of held) if (h.until < now) held.delete(key);
    const oldest = held.keys().next().value;
    if (held.size >= mostHeld && oldest) held.delete(oldest);
    const key = randomBytes(32).toString("base64url");
    held.set(key, {
      ...what,
      text: what.text.slice(0, commentLength),
      name: what.name.slice(0, commentNameLength),
      until: now + heldMinutes * 60_000,
    });
    setCookie(c, heldCookie, key, tools.cookie(heldMinutes * 60));
  };
  /** What this browser wrote before signing in, for this page. */
  const heldFor = (c: Context, to: { on: string; to: string }) => {
    const h = held.get(getCookie(c, heldCookie) ?? "");
    return h && h.until > Date.now() && h.on === to.on && h.to === to.to ? h : null;
  };
  const letGo = (c: Context) => {
    const key = getCookie(c, heldCookie);
    if (!key) return;
    held.delete(key);
    deleteCookie(c, heldCookie, { path: "/account" });
  };

  const gone = (c: Context, err: unknown) =>
    page(
      c,
      "Comments",
      html`<section class="card"><h1>This can't be commented on</h1>${oops(err)}<div class="links"><a href="/">Go to the home page</a></div></section>`,
      { status: 404 },
    );

  /** The page for writing one: for an answer, after signing in, or to put something right. */
  const write = (
    c: Context,
    at: { on: string; to: string },
    typed: { name: string; text: string } | null,
    error?: unknown,
  ) => {
    const s = sessionOf(c);
    let about: ReturnType<typeof comments.writing>;
    try {
      about = comments.writing(at.on, at.to);
    } catch (err) {
      // The comment it answers may be gone while the page is fine, and what they wrote shouldn't be lost.
      if (at.to && typed?.text) return write(c, { on: at.on, to: "" }, typed, err);
      return gone(c, err);
    }
    if (about.membersOnly && !s) return toSignIn(c, commentAddress(at.on, at.to));
    const ready = s && typed && !error;
    const heading = ready ? "Post your comment?" : about.to ? "Reply" : "Write a comment";
    return page(
      c,
      heading,
      html`<section class="card">
        <h1>${heading}</h1>
        <p class="soft">${ready ? "You're signed in. This is what you wrote" : "On"} ${ready ? "on " : ""}<a href="${about.path}">${about.title}</a>${ready ? ". You can still change it." : ""}</p>
        ${about.to ? html`<blockquote><strong>${about.to.name || (about.to.staff ? { author: "Author", editor: "Editor", team: "Site team" }[about.to.role ?? "team"] : "Reader")}</strong><p>${about.to.text.length > 300 ? `${about.to.text.slice(0, 300)}…` : about.to.text}</p></blockquote>` : ""}
        ${error ? oops(error) : ""}
        <form method="post" action="/account/comment">
          <input type="hidden" name="on" value="${at.on}" /><input type="hidden" name="to" value="${at.to}" />
          <label for="text">Your ${about.to ? "reply" : "comment"}</label>
          <textarea id="text" name="text" rows="6" maxlength="${commentLength}" required ${error ? html`aria-invalid="true"` : ""} ${ready ? "" : "autofocus"}>${typed?.text ?? ""}</textarea>
          <label for="name">Name to show <span class="soft">(you can leave it empty)</span></label>
          <input id="name" name="name" maxlength="${commentNameLength}" autocomplete="nickname" value="${typed?.name || (s ? comments.lastName(s.member) : "")}" />
          <button class="main">${about.to ? "Post reply" : "Post comment"}</button>
        </form>
        <p class="soft status">${s ? "Your email address is never shown." : "We'll ask for your email address to send you a code. It's never shown."}</p>
        <div class="links"><a href="${about.path}#comments">Cancel</a></div>
      </section>`,
      { status: error ? 422 : 200 },
    );
  };

  const placeOf = (from: { on?: string; to?: string }) => ({
    on: (from.on ?? "").slice(0, 100),
    to: (from.to ?? "").slice(0, 100),
  });

  app.get(
    "/account/comment",
    on((c) => {
      const at = placeOf({ on: c.req.query("on") ?? "", to: c.req.query("to") ?? "" });
      return write(c, at, heldFor(c, at));
    }),
  );
  // Only from this site, like every form here. The page it's on is the same for everyone, so it can't
  // hold a token for one visitor. The sign-in cookie isn't sent with a form on another site either.
  app.post(
    "/account/comment",
    form((c, body) => {
      const at = placeOf(body);
      const typed = { name: body.name ?? "", text: body.text ?? "" };
      if (!sessionOf(c)) {
        try {
          comments.writing(at.on, at.to);
          comments.check(typed);
        } catch (err) {
          return write(c, at, typed, err);
        }
        hold(c, { ...at, ...typed });
        return toSignIn(c, commentAddress(at.on, at.to));
      }
      try {
        const done = comments.post(tokenOf(c), { ...at, ...typed });
        letGo(c);
        tools.flush();
        return c.redirect(
          done.status === "shown"
            ? `${done.path}#comment-${done.id}`
            : `/account/comment/waiting?on=${encodeURIComponent(at.on)}`,
          303,
        );
      } catch (err) {
        if (!isContentFlurryError(err)) throw err;
        return write(c, at, typed, err satisfies ContentFlurryError);
      }
    }),
  );
  app.get(
    "/account/comment/waiting",
    mine((c) => {
      let path = "/";
      try {
        path = comments.writing(placeOf({ on: c.req.query("on") ?? "" }).on).path;
      } catch {}
      return page(
        c,
        "Your comment is waiting",
        html`<section class="card"><h1>Thanks, we got your comment</h1>
          <p>It shows on the page once someone here has approved it. ${comments.settings()?.approve === "first" ? "We check each person's first comment, and any with a web address in it." : "We check every comment."}</p>
          <a class="button main" href="${path}">Back to the page</a>
          <div class="links"><a href="/account/comments">See your comments</a></div></section>`,
      );
    }),
  );

  // ---------- a member's own comments ----------

  const day = (iso: string) => new Date(iso).toLocaleDateString("en", { dateStyle: "medium" });
  app.get(
    "/account/comments",
    mine((c, s) => {
      const own = comments.own(s.member);
      return page(
        c,
        "Your comments",
        html`<h1>Your comments</h1>
        ${c.req.query("done") === "deleted" ? html`<p class="done" role="status">Your comment was deleted.</p>` : ""}
        <section class="card">${
          own.length
            ? html`<p class="soft">To change one, delete it and write it again. Deleting your account deletes them all.</p>
              <ul>${own.map(
                (
                  o,
                ) => html`<li><div class="row"><div><strong>${o.on.path ? html`<a href="${o.on.path}${o.status === "shown" ? `#comment-${o.id}` : ""}">${o.on.title}</a>` : o.on.title}</strong>
                  <span class="soft">${day(o.at)}${o.name ? ` as ${o.name}` : ""}${o.status === "waiting" ? ". Waiting to be approved" : ""}</span><p class="said">${o.text}</p></div>
                  <a class="button danger" href="/account/comments/delete?id=${o.id}" aria-label="Delete your comment on ${o.on.title}">Delete</a></div></li>`,
              )}</ul>`
            : html`<p class="soft">You haven't written any.</p>`
        }</section>
        <div class="links"><a href="/account">Your account</a></div>`,
        { wide: true },
      );
    }),
  );
  app.get(
    "/account/comments/delete",
    mine((c, s) => {
      const comment = comments.own(s.member).find((o) => o.id === c.req.query("id"));
      if (!comment) return c.redirect("/account/comments", 303);
      return page(
        c,
        "Delete this comment?",
        html`<section class="card"><h1>Delete this comment?</h1><blockquote><p class="said">${comment.text}</p></blockquote>
          <p>It's gone for good. If someone answered it, their answer stays, with a line saying that a comment was removed.</p>
          <form method="post" action="/account/comments/delete">${hidden(s)}<input type="hidden" name="id" value="${comment.id}" /><button class="main danger">Delete it</button></form>
          <div class="links"><a href="/account/comments">Cancel</a></div></section>`,
      );
    }),
  );
  app.post(
    "/account/comments/delete",
    change(
      "/account/comments",
      (c, _, body) => {
        try {
          comments.deleteOwn(tokenOf(c), body.id ?? "");
        } catch (err) {
          if (!isContentFlurryError(err)) throw err;
        }
        return c.redirect("/account/comments?done=deleted", 303);
      },
      false,
    ),
  );
}
