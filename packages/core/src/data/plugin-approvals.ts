import type { Permission } from "../access/role.ts";
import type { Bare } from "./database.ts";
import { rewrite } from "./plural-names.ts";

/** What each word in a permission such as `content:read:posts` opened until 0.20.0. */
const opened: Record<string, Pick<Permission, "can" | "fields" | "if">> = {
  read: { can: ["see"], fields: ["all"], if: { published: true } },
  readDrafts: { can: ["see"], fields: ["all"], if: true },
  write: { can: ["create", "write"], fields: ["all"], if: true },
  publish: { can: ["write"], fields: ["published"], if: true },
  delete: { can: ["delete"], if: true },
};

/** Keep what owners allowed their plugins, now that a plugin's permissions are written as a role's are. */
export function approvalsAsRoles(db: Bare): void {
  rewrite(db, "plugins", "approved", (approved) =>
    (approved as string[]).map((ask) => {
      const [, word = "", type = "", field] =
        /^content:(\w+):(\w+|\*)(?:\.(\w+))?$/.exec(ask) ?? [];
      const what = opened[word];
      if (!what) return ask;
      const { can, fields, if: when } = what;
      return `allow:${JSON.stringify({
        can: field && word === "write" ? ["write"] : can,
        tables: [type === "*" ? "all" : type],
        ...(fields ? { fields: field ? [field] : fields } : {}),
        whose: "any",
        if: when,
      })}`;
    }),
  );
}
