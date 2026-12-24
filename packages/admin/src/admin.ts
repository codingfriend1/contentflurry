import { Hono } from "hono";
import type { AdminEnv } from "./env.ts";
import type { AdminOptions } from "./options.ts";
import { assetRoutes } from "./pages/assets.ts";
import { groupPages } from "./pages/audience/groups.ts";
import { memberPages } from "./pages/audience/members.ts";
import { peopleKinds } from "./pages/audience/people-kinds.ts";
import { subscriberPages } from "./pages/audience/subscribers.ts";
import { changeType } from "./pages/content/change-type.ts";
import { commentPages } from "./pages/content/comments.ts";
import { contentPages } from "./pages/content/content.ts";
import { editorPages } from "./pages/content/editor.ts";
import { fixes } from "./pages/content/fixes.ts";
import { mediaPages } from "./pages/content/media.ts";
import { trash } from "./pages/content/trash.ts";
import { typePages } from "./pages/content/types.ts";
import { places } from "./pages/design/places.ts";
import { themePages } from "./pages/design/theme.ts";
import { activity } from "./pages/health/activity.ts";
import { backups } from "./pages/health/backups.ts";
import { privacy } from "./pages/health/privacy.ts";
import { updates } from "./pages/health/updates.ts";
import { home } from "./pages/home.ts";
import { pluginPages } from "./pages/plugins.ts";
import { cdn } from "./pages/settings/cdn.ts";
import { emailPages } from "./pages/settings/email.ts";
import { exportPage } from "./pages/settings/export.ts";
import { importPages } from "./pages/settings/import.ts";
import { readers } from "./pages/settings/readers.ts";
import { rulePages } from "./pages/settings/rules.ts";
import { access } from "./pages/staff/access.ts";
import { accountPages } from "./pages/staff/account.ts";
import { accountEmail } from "./pages/staff/account-email.ts";
import { apiPage } from "./pages/staff/api.ts";
import { approvals } from "./pages/staff/approvals.ts";
import { claude } from "./pages/staff/claude.ts";
import { connect } from "./pages/staff/connect.ts";
import { keys } from "./pages/staff/keys.ts";
import { peoplePages } from "./pages/staff/people.ts";
import { abilityPages } from "./pages/staff/role-abilities.ts";
import { rolePages } from "./pages/staff/roles.ts";
import { signInRoutes } from "./pages/staff/sign-in.ts";
import { webhooks } from "./pages/staff/webhooks.ts";
import { formData } from "./session.ts";
import { adminTools } from "./tools.ts";

// shortcut: English only. Its words have to move to a catalog before it can be translated (invariant 12).

/**
 * The admin. Each area has a folder of its own in `pages/`, and what they share comes from `tools.ts`.
 * `signInRoutes` goes before the others: it adds the check that every page after it needs.
 * Each other section is its own `new Hono<AdminEnv>()`, mounted at its address below, and takes
 * what it needs from `c.var`.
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
  pages.route("/admin/approvals", approvals);
  pages.route("/admin/connect", connect);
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
  pages.route("/admin/roles/abilities", abilityPages);
  pages.route("/admin/roles", rolePages);
  pages.route("/admin/types", changeType);
  pages.route("/admin/types", typePages);
  pages.route("/admin", home);
  pages.route("/admin", contentPages);
  pages.route("/admin", importPages);
  pages.route("/admin", editorPages);
  pages.route("/admin/account/email", accountEmail);
  pages.route("/admin", accountPages);
  pages.route("/admin", peoplePages);
  pages.onError((err, c) => {
    if (c.req.header("accept") === "application/json") throw err;
    return admin.fail(c, err);
  });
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
