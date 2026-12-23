import type { Principal } from "@contentflurry/core";
import type { Admin } from "./tools.ts";

/**
 * What every section of the admin finds on `c.var`, set once for each request in `admin.ts`.
 * A section takes what it needs: `const { broker, me, page } = c.var`.
 */
export type AdminEnv = {
  Variables: Omit<Admin, "me"> & {
    /** Who is signed in. */
    me: Principal;
    /** The form that was sent. */
    body: Record<string, string | string[] | File>;
  };
};
