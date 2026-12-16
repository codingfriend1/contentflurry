import {
  type CommentForReview,
  type CommentSettings,
  type CommentStatus,
  type ContentFlurryError,
  can,
  commentLength,
  commentNameLength,
  isContentFlurryError,
  removedCommentDays,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import type { AdminTools } from "./members-page.ts";

type Html = ReturnType<typeof html>;

const views = [
  ["waiting", "Waiting"],
  ["shown", "On the site"],
  ["removed", "Removed"],
] as const satisfies readonly (readonly [CommentStatus, string])[];
const step = 50;

/**
 * Content → Comments (D-137): what readers wrote, for whoever can publish the page it's on. What's
 * waiting comes first, since that's what needs someone.
 */
export function commentRoutes(
  app: Hono,
  tools: AdminTools & {
    /** A plain name for a content type, such as "Posts". */
    plural: (type: string) => string;
    /** Whether the theme in use shows comments. */
    themeShows: () => boolean;
    siteName: () => string;
  },
): void {
  const { broker, me, page, hidden, fail, shortDate, formData } = tools;
  const comments = broker.comments;
  const runsSite = () => can(me(), "principals:manage");

  /** Something typed wrong: say why above the form, with what was typed still there. */
  const problem = (err: unknown): Html => {
    if (!isContentFlurryError(err) || err.code !== "CF-COM001") throw err;
    const said = (err as ContentFlurryError).message.replace(/^That can't be done: /, "");
    return html`<p class="warning" role="alert">${said[0]?.toUpperCase()}${said.slice(1)}</p>`;
  };

  // ---------- how comments work ----------

  const settingsPage = (c: Context, s: CommentSettings | null, error?: Html) => {
    const on = comments.settings() !== null;
    const types = Object.entries(broker.types).flatMap(([type, def]) =>
      // Something to read is something to talk about. A list of posts under a category isn't.
      def.route &&
      !broker.isPrivateType(type) &&
      Object.values(def.fields).some((f) => f.kind === "richText")
        ? [type]
        : [],
    );
    const ticked = s?.types ?? (types.includes("post") ? ["post"] : []);
    const ready = broker.members.settings() !== null;
    return page(
      c,
      on ? "How comments work" : "Comments",
      html`${on ? html`<p class="crumb"><a href="/admin/comments">← Comments</a></p>` : ""}
        <div class="page-head"><div><h1>${on ? "How comments work" : "Comments"}</h1>
          ${on ? "" : html`<p class="lede">Let readers talk with you, and each other, under your posts.</p>`}</div></div>
        ${
          on
            ? ""
            : html`<section class="card"><h2>How it works</h2>
              <p>Readers confirm their email address with a code before they can post. That keeps most spam out, and the address is never shown. They choose the name people see, or leave it empty.</p>
              <p>You approve a reader's first comment. After that, what they write shows at once. They can delete their own comments at any time.</p></section>`
        }
        ${
          ready
            ? html`${error ?? ""}<form method="post" action="/admin/comments/settings" class="hook-form">${hidden(c)}
              <section class="card"><h2>Where readers can comment</h2>
                <fieldset class="checks"><legend class="visually-hidden">Where readers can comment</legend>
                  ${types.map((t) => html`<label class="check"><input type="checkbox" name="type" value="${t}" ${ticked.includes(t) ? "checked" : ""} /> <span>${tools.plural(t)}</span></label>`)}</fieldset>
                <p class="muted">You can stop new comments on a single page under its <strong>Publish</strong> tab.</p></section>
              <section class="card"><h2>What waits for you</h2>
                <fieldset class="checks described"><legend class="visually-hidden">What waits for you</legend>
                  <label class="check"><input type="radio" name="approve" value="first" ${s?.approve === "every" ? "" : "checked"} /> <span><strong>A reader's first comment</strong> <span class="muted">And any with a web address in it, since that's what most spam has.</span></span></label>
                  <label class="check"><input type="radio" name="approve" value="every" ${s?.approve === "every" ? "checked" : ""} /> <span><strong>Every comment</strong> <span class="muted">Nothing shows until someone here has read it.</span></span></label>
                </fieldset>
                <p class="muted">You get one email when something starts waiting, not one for each. Change that under <a href="/admin/email">Settings → Email</a>.</p></section>
              <div class="actions"><button class="primary">${on ? "Save" : "Turn on comments"}</button>${on ? html`<a class="button quiet" href="/admin/comments">Cancel</a>` : ""}</div></form>`
            : html`<section class="card"><h2>Turn on members first</h2><p>Readers sign in to comment, so your site needs members. Let anyone join, or only people you add.</p>
              <div class="actions"><a class="button primary" href="/admin/members">Turn on members</a></div></section>`
        }
        ${
          on
            ? html`<section class="card"><h2>Turn comments off</h2><p class="muted">Comments disappear from your site and nobody can write one. They're kept, so you can turn it on again.</p>
              ${tools.button(c, "/admin/comments/off", "Turn comments off", "danger", "Turn comments off? They disappear from every page until you turn it on again.")}</section>`
            : ""
        }`,
      error ? 422 : 200,
    );
  };

  app.get("/admin/comments/settings", (c) => {
    if (!runsSite()) return c.redirect("/admin/comments", 303);
    return settingsPage(c, comments.settings());
  });
  app.post("/admin/comments/settings", (c) => {
    const body = formData(c);
    const s: CommentSettings = {
      types: [body.type ?? []].flat().map(String),
      approve: body.approve === "every" ? "every" : "first",
    };
    const on = comments.settings() !== null;
    try {
      comments.saveSettings(me(), s);
      return c.redirect(`/admin/comments?done=${on ? "updated" : "comments-on"}`, 303);
    } catch (err) {
      try {
        return settingsPage(c, s, problem(err));
      } catch (other) {
        return fail(c, other);
      }
    }
  });
  app.post("/admin/comments/off", (c) => {
    try {
      comments.turnOff(me());
      return c.redirect("/admin/comments?done=comments-off", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // ---------- the comments ----------

  interface Wrong {
    id: string;
    name: string;
    text: string;
    error: Html;
  }
  const listPage = (
    c: Context,
    at: { show: CommentStatus; on: string; shown: number },
    wrong?: Wrong,
  ) => {
    const settings = comments.settings();
    if (!settings) {
      if (runsSite()) return settingsPage(c, null);
      return page(
        c,
        "Comments",
        html`<h1>Comments</h1><section class="card empty"><p><strong>Comments are off.</strong></p><p class="muted">The site's owner or an admin can turn them on here.</p></section>`,
      );
    }
    const { comments: rows, counts } = comments.list(me(), {
      show: at.show,
      limit: at.shown,
      ...(at.on ? { on: at.on } : {}),
    });
    const link = (changes: Record<string, string | number>) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries({ ...at, ...changes }))
        if (v && !(k === "shown" && v === step) && !(k === "show" && v === "waiting"))
          params.set(k, String(v));
      return `/admin/comments${params.size ? `?${params}` : ""}`;
    };
    const act = (id: string, what: string, text: string, kind: string, name: string) =>
      html`<form method="post" action="/admin/comments/${id}/${what}" class="inline">${hidden(c)}<input type="hidden" name="show" value="${at.show}" /><input type="hidden" name="on" value="${at.on}" /><button class="${kind}" aria-label="${text}: the comment by ${name}">${text}</button></form>`;
    const nameOf = (who: { name: string; staff: boolean }) =>
      who.name || (who.staff ? tools.siteName() : "Reader");
    const one = (r: CommentForReview) => {
      const name = nameOf(r);
      const off = wrong?.id === r.id ? wrong : undefined;
      return html`<li id="c-${r.id}" class="comment-row">
        <p class="comment-who"><strong>${name}</strong>${r.staff ? html` <span class="badge">Site team</span>` : ""}${r.first && r.status === "waiting" ? html` <span class="badge waiting">First comment</span>` : ""}
          <span class="muted">${shortDate(r.at)} on ${r.on.path ? html`<a href="${r.on.path}${r.status === "shown" ? `#comment-${r.id}` : ""}">${r.on.title}</a>` : html`${r.on.title} (not live)`}</span></p>
        ${r.to ? html`<p class="comment-to muted">Answering ${nameOf(r.to)}: “${r.to.text.length > 140 ? `${r.to.text.slice(0, 140)}…` : r.to.text}”</p>` : ""}
        <p class="comment-said">${r.text}</p>
        <div class="row-actions">
          ${r.status === "waiting" ? act(r.id, "approve", "Approve", "primary", name) : ""}
          ${r.status === "removed" ? act(r.id, "restore", "Put back", "", name) : act(r.id, "remove", "Remove", "danger", name)}
          ${r.memberId ? html`<a class="button quiet" href="/admin/members/${r.memberId}">See this member</a>` : ""}
        </div>
        ${
          r.status === "removed"
            ? ""
            : html`<details class="comment-answer" ${off ? "open" : ""}><summary>Reply</summary>
              ${off?.error ?? ""}
              <form method="post" action="/admin/comments/${r.id}/reply" class="hook-form">${hidden(c)}<input type="hidden" name="show" value="${at.show}" /><input type="hidden" name="on" value="${at.on}" />
                <label>Your reply <textarea name="text" rows="3" maxlength="${commentLength}" required>${off?.text ?? ""}</textarea></label>
                <label>Name to show <input name="name" maxlength="${commentNameLength}" autocomplete="off" placeholder="${tools.siteName()}" value="${off?.name ?? comments.lastStaffName(me())}" /></label>
                <div class="actions"><button class="primary">${r.status === "waiting" ? "Approve and reply" : "Reply"}</button></div></form></details>`
        }</li>`;
    };
    const on = at.on ? rows[0]?.on.title : undefined;
    return page(
      c,
      "Comments",
      html`<div class="page-head"><div><h1>Comments</h1>
          <p class="lede">${at.on ? html`${on ? html`On <strong>${on}</strong>. ` : ""}<a href="/admin/comments">Show every page</a>` : "What readers write under your pages."}</p></div>
          ${runsSite() ? html`<a class="button" href="/admin/comments/settings">Settings</a>` : ""}</div>
        ${tools.themeShows() ? "" : html`<p class="warning" role="status"><strong>Your theme doesn't show comments yet.</strong> Readers can't see them or write one. Whoever made it can add them with one line: <a href="https://contentflurry.com/guides/build-a-theme#comments">how</a>. The two themes that come with ContentFlurry have it.</p>`}
        ${broker.members.settings() ? "" : html`<p class="warning" role="status"><strong>Members are off, so nobody can write a comment.</strong> ${runsSite() ? html`<a href="/admin/members">Turn them on</a>` : ""}</p>`}
        <nav class="chips" aria-label="Show">${views.map(
          ([v, label]) =>
            html`<a href="${link({ show: v, shown: step })}" ${v === at.show ? html`aria-current="true"` : ""}>${label} <b>${counts[v]}</b></a>`,
        )}</nav>
        ${at.show === "removed" && rows.length ? html`<p class="muted">Each is deleted for good ${removedCommentDays} days after it was removed.</p>` : ""}
        ${
          rows.length
            ? html`<section class="card"><ul class="comment-rows">${rows.map(one)}</ul></section>`
            : html`<section class="card empty"><p><strong>${at.show === "waiting" ? "Nothing is waiting for you." : at.show === "shown" ? "No comments yet." : "Nothing was removed."}</strong></p>
              <p class="muted">${at.show === "waiting" ? "New comments that need a look show up here, and on your home page." : at.show === "shown" ? "They show here once readers write some." : "What you remove can be put back from here."}</p></section>`
        }
        ${rows.length < counts[at.show] && at.shown < 500 ? html`<p class="pager"><a class="button" href="${link({ shown: at.shown + step })}#c-${rows.at(-1)?.id ?? ""}">Load more</a></p>` : ""}`,
      wrong ? 422 : 200,
    );
  };
  const viewOf = (from: { show?: unknown; on?: unknown; shown?: unknown }) => ({
    show: views.find(([v]) => v === from.show)?.[0] ?? "waiting",
    on: typeof from.on === "string" ? from.on.slice(0, 100) : "",
    shown: Math.min(Math.max(Number.parseInt(String(from.shown ?? ""), 10) || step, step), 500),
  });

  app.get("/admin/comments", (c) => {
    try {
      return listPage(c, viewOf(c.req.query()));
    } catch (err) {
      return fail(c, err);
    }
  });

  // The page in the editor: whether it takes comments.
  app.post("/admin/comments-on/:id/:what", (c) => {
    const id = c.req.param("id");
    const close = c.req.param("what") === "close";
    if (!close && c.req.param("what") !== "open") return c.notFound();
    try {
      comments.setClosed(me(), id, close);
      return c.redirect(
        `/admin/edit/${id}?done=${close ? "comments-closed" : "comments-open"}`,
        303,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/comments/:id/:action", (c) => {
    const id = c.req.param("id");
    const body = formData(c);
    const view = viewOf(body);
    const done = (what: string) => {
      const params = new URLSearchParams({
        ...(view.show === "waiting" ? {} : { show: view.show }),
        ...(view.on ? { on: view.on } : {}),
        done: what,
      });
      return c.redirect(`/admin/comments?${params}`, 303);
    };
    try {
      switch (c.req.param("action")) {
        case "approve":
          comments.approve(me(), id);
          return done("comment-approved");
        case "remove":
          comments.remove(me(), id);
          return done("comment-removed");
        case "restore":
          comments.restore(me(), id);
          return done("comment-restored");
        case "reply": {
          const typed = { name: String(body.name ?? ""), text: String(body.text ?? "") };
          try {
            comments.reply(me(), id, typed);
            return done("comment-replied");
          } catch (err) {
            return listPage(c, view, { id, ...typed, error: problem(err) });
          }
        }
        default:
          return c.notFound();
      }
    } catch (err) {
      return fail(c, err);
    }
  });
}
