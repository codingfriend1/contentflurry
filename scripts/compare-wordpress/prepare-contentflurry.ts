// Turns on members and comments in the ContentFlurry copy of the seed site, so its article pages
// show their comments the way WordPress does. Members need email, so it saves a mail server that
// doesn't exist: nothing in the comparison sends any. Run it once after the import, with the site
// stopped.
//
//   node scripts/compare-wordpress/prepare-contentflurry.ts <site-folder>

import { resolve } from "node:path";
import { ownerPrincipal } from "../../packages/admin/src/index.ts";
import { createLogger, readEnv } from "../../packages/core/src/index.ts";
import { createSite } from "../../packages/server/src/index.ts";

const dir = resolve(process.argv[2] ?? ".");
const env = readEnv({ ...process.env, CONTENTFLURRY_DATA_DIR: resolve(dir, "data") });
const site = await createSite(dir, env, createLogger({ level: "warn" }));
const owner = site.broker.principal(ownerPrincipal);
site.broker.mail.save(owner, site.secret, {
  host: "smtp.seed.example",
  port: 587,
  password: "not-used",
  fromAddress: "site@seed.example",
  topics: [],
});
site.broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 7 });
site.broker.comments.saveSettings(owner, { types: ["posts"], approve: "first" });
process.stdout.write("Members and comments are on.\n");
process.exit(0);
