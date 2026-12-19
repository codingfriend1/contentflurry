import { adminPasskeys } from "./admin-passkeys.ts";
import { adminAreas } from "./areas.ts";
import { formFields } from "./form-fields.ts";
import { adminFrame } from "./frame.ts";
import type { AdminOptions } from "./options.ts";
import { roleWords } from "./role-words.ts";
import { adminServices } from "./services.ts";
import { adminSession } from "./session.ts";
import { siteWords } from "./site-words.ts";

export type Session = ReturnType<typeof adminSession>;
export type Areas = ReturnType<typeof adminAreas>;
export type Frame = ReturnType<typeof adminFrame>;
export type SiteWords = ReturnType<typeof siteWords>;
export type RoleWords = ReturnType<typeof roleWords>;

/** What the admin's pages share. Each part is made with the ones before it. */
export function adminTools(options: AdminOptions) {
  const session = adminSession(options);
  const withAreas = { ...session, ...adminAreas(session) };
  const withFrame = { ...withAreas, ...adminFrame(withAreas) };
  const withSite = { ...withFrame, ...siteWords(withFrame) };
  const withRoles = { ...withSite, ...roleWords(withSite) };
  return {
    ...withRoles,
    ...formFields(withRoles),
    ...adminServices(session),
    passkeys: adminPasskeys(session),
  };
}
export type Admin = ReturnType<typeof adminTools>;
