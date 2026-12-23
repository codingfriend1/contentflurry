import { Hono } from "hono";
import type { AdminEnv } from "./env.ts";
import type { AdminOptions } from "./options.ts";
import { access } from "./pages/access.ts";
import { accountRoutes } from "./pages/account.ts";
import { activity } from "./pages/activity.ts";
import { apiPage } from "./pages/api.ts";
import { assetRoutes } from "./pages/assets.ts";
import { backups } from "./pages/backups.ts";
import { cdn } from "./pages/cdn.ts";
import { changeType } from "./pages/change-type.ts";
import { claude } from "./pages/claude.ts";
import { commentPages } from "./pages/comments.ts";
import { contentPages } from "./pages/content.ts";
import { editorPages } from "./pages/editor.ts";
import { emailPages } from "./pages/email.ts";
import { exportPage } from "./pages/export.ts";
import { fixes } from "./pages/fixes.ts";
import { groupPages } from "./pages/groups.ts";
import { home } from "./pages/home.ts";
import { importPages } from "./pages/import.ts";
import { keys } from "./pages/keys.ts";
import { mediaPages } from "./pages/media.ts";
import { memberPages } from "./pages/members.ts";
import { peopleRoutes } from "./pages/people.ts";
import { peopleKinds } from "./pages/people-kinds.ts";
import { places } from "./pages/places.ts";
import { pluginPages } from "./pages/plugins.ts";
import { privacy } from "./pages/privacy.ts";
import { readers } from "./pages/readers.ts";
import { rolePages } from "./pages/roles.ts";
import { rulePages } from "./pages/rules.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { subscriberPages } from "./pages/subscribers.ts";
import { themePages } from "./pages/theme.ts";
import { trash } from "./pages/trash.ts";
import { typePages } from "./pages/types.ts";
import { updates } from "./pages/updates.ts";
import { webhooks } from "./pages/webhooks.ts";
import { formData } from "./session.ts";
import { adminTools } from "./tools.ts";

// shortcut: English only. Its words have to move to a catalog before it can be translated (invariant 12).

/**
 * The admin. Each area has a file of its own in `pages/`, and what they share comes from `tools.ts`.
 * `signInRoutes` goes before the others: it adds the check that every page after it needs.
 * A section in the newer style is its own `new Hono<AdminEnv>()`, mounted at its address below,
 * and takes what it needs from `c.var`.
 */
export function mountAdmin(app: Hono, options: AdminOptions): void {
  const admin = adminTools(options);
  assetRoutes(app);
  signInRoutes(app, admin);
  // Everything here may throw: what went wrong, and how to fix it, is shown as a page of its own.
  // A script that asked for JSON gets it as JSON, from where the whole site's errors end up.
  const pages = new Hono<AdminEnv>();
  // What every section shares, on `c.var`. Who is signed in is known by now: signing in came first.
  pages.use("/admin/*", async (c, next) => {
    for (const [name, part] of Object.entries({ ...admin, me: admin.me(), body: formData(c) }))
      c.set(name as keyof AdminEnv["Variables"], part as never);
    await next();
  });
  pages.route("/admin/webhooks", webhooks);
  pages.route("/admin/trash", trash);
  pages.route("/admin/backups", backups);
  pages.route("/admin/claude", claude);
  pages.route("/admin/fixes", fixes);
  pages.route("/admin/keys", keys);
  pages.route("/admin/export", exportPage);
  pages.route("/admin/updates", updates);
  pages.route("/admin/access", access);
  pages.route("/admin/api", apiPage);
  pages.route("/admin/cdn", cdn);
  pages.route("/admin/email", emailPages);
  pages.route("/admin/media", mediaPages);
  pages.route("/admin/places", places);
  pages.route("/admin/privacy", privacy);
  pages.route("/admin/readers", readers);
  pages.route("/admin", activity);
  pages.route("/admin", rulePages);
  pages.route("/admin/plugins", pluginPages);
  pages.route("/admin", themePages);
  pages.route("/admin/roles", rolePages);
  pages.route("/admin/types", changeType);
  pages.route("/admin/types", typePages);
  pages.route("/admin", home);
  pages.route("/admin", contentPages);
  pages.route("/admin", importPages);
  pages.route("/admin", editorPages);
  pages.onError((err, c) => {
    if (c.req.header("accept") === "application/json") throw err;
    return admin.fail(c, err);
  });
  // The older sections still add themselves to the app they're given, until each becomes its own Hono.
  for (const routes of [accountRoutes, peopleRoutes]) routes(pages as unknown as Hono, admin);
  // People sign in to the public site with a code by email, so without email there are no members.
  // After the pages about people, which take /admin/people/<name> first.
  if (options.sendMail) {
    pages.route("/admin", commentPages);
    pages.route("/admin/members", memberPages);
    pages.route("/admin/groups", groupPages);
    pages.route("/admin/subscribers", subscriberPages);
    pages.route("/admin/people", peopleKinds);
  }
  app.route("/", pages);
}
