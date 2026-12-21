import { Hono } from "hono";
import type { AdminOptions } from "./options.ts";
import { accessRoutes } from "./pages/access.ts";
import { accountRoutes } from "./pages/account.ts";
import { activityRoutes } from "./pages/activity.ts";
import { apiRoutes } from "./pages/api.ts";
import { assetRoutes } from "./pages/assets.ts";
import { backupRoutes } from "./pages/backups.ts";
import { cdnRoutes } from "./pages/cdn.ts";
import { claudeRoutes } from "./pages/claude.ts";
import { commentRoutes } from "./pages/comments.ts";
import { contentRoutes } from "./pages/content.ts";
import { editorRoutes } from "./pages/editor.ts";
import { emailRoutes } from "./pages/email.ts";
import { exportRoutes } from "./pages/export.ts";
import { fixRoutes } from "./pages/fixes.ts";
import { groupRoutes } from "./pages/groups.ts";
import { homeRoutes } from "./pages/home.ts";
import { importRoutes } from "./pages/import.ts";
import { keyRoutes } from "./pages/keys.ts";
import { mediaRoutes } from "./pages/media.ts";
import { memberRoutes } from "./pages/members.ts";
import { peopleRoutes } from "./pages/people.ts";
import { peopleKindRoutes } from "./pages/people-kinds.ts";
import { placeRoutes } from "./pages/places.ts";
import { pluginRoutes } from "./pages/plugins.ts";
import { privacyRoutes } from "./pages/privacy.ts";
import { readersRoutes } from "./pages/readers.ts";
import { roleRoutes } from "./pages/roles.ts";
import { ruleRoutes } from "./pages/rules.ts";
import { signInRoutes } from "./pages/sign-in.ts";
import { subscriberRoutes } from "./pages/subscribers.ts";
import { themeRoutes } from "./pages/theme.ts";
import { trashRoutes } from "./pages/trash.ts";
import { typeRoutes } from "./pages/types.ts";
import { updateRoutes } from "./pages/updates.ts";
import { webhookRoutes } from "./pages/webhooks.ts";
import { adminTools } from "./tools.ts";

// shortcut: English only. Its words have to move to a catalog before it can be translated (invariant 12).

/**
 * The admin. Each area has a file of its own in `pages/`, and what they share comes from `tools.ts`.
 * `signInRoutes` goes before the others: it adds the check that every page after it needs.
 */
export function mountAdmin(app: Hono, options: AdminOptions): void {
  const admin = adminTools(options);
  assetRoutes(app);
  signInRoutes(app, admin);
  // Everything here may throw: what went wrong, and how to fix it, is shown as a page of its own.
  // A script that asked for JSON gets it as JSON, from where the whole site's errors end up.
  const pages = new Hono();
  pages.onError((err, c) => {
    if (c.req.header("accept") === "application/json") throw err;
    return admin.fail(c, err);
  });
  for (const routes of [
    homeRoutes,
    contentRoutes,
    editorRoutes,
    trashRoutes,
    claudeRoutes,
    keyRoutes,
    apiRoutes,
    webhookRoutes,
    emailRoutes,
    cdnRoutes,
    readersRoutes,
    placeRoutes,
    pluginRoutes,
    themeRoutes,
    ruleRoutes,
    typeRoutes,
    importRoutes,
    exportRoutes,
    activityRoutes,
    privacyRoutes,
    updateRoutes,
    fixRoutes,
    mediaRoutes,
    backupRoutes,
    accountRoutes,
    roleRoutes,
    accessRoutes,
    peopleRoutes,
  ])
    routes(pages, admin);
  // People sign in to the public site with a code by email, so without email there are no members.
  if (options.sendMail) {
    memberRoutes(pages, admin);
    peopleKindRoutes(pages, admin);
    groupRoutes(pages, admin);
    commentRoutes(pages, admin);
    subscriberRoutes(pages, admin);
  }
  app.route("/", pages);
}
