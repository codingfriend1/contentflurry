import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ContentFlurryError,
  checkOffsite,
  ensureSecret,
  readEnv,
  recoverSite,
} from "@contentflurry/core";
import { recipientOf } from "@contentflurry/security";
import {
  fetchBackup,
  type S3Options,
  s3,
  storageProblem,
  storedBackups,
} from "@contentflurry/server";
import { hidden } from "./ask.ts";
import type { Ask } from "./deploy.ts";
import { t } from "./messages.ts";

const shown = 15;

/** Put a site back from its storage on a new server, with the recovery key (D-093). */
export async function runRecover(
  siteDir: string,
  env: NodeJS.ProcessEnv,
  ask: Ask,
  out: (line: string) => void,
  storage: S3Options = {},
): Promise<number> {
  out(t("recoverIntro"));
  const typed = {
    endpoint: await ask(t("recoverEndpoint")),
    bucket: await ask(t("recoverBucket")),
    region: await ask(t("recoverRegion")),
    accessKey: await ask(t("recoverKeyId")),
  };
  const account = checkOffsite(typed);
  const secretKey = (await ask(hidden + t("recoverSecret"))).trim();
  const store = s3({ ...account, secretKey }, storage);
  try {
    const found = await storedBackups(store);
    if (!found.length) {
      out(t("recoverNone"));
      return 1;
    }
    found.slice(0, shown).forEach((b, i) => {
      out(
        t("recoverItem", {
          n: i + 1,
          at: b.createdAt.slice(0, 16).replace("T", " "),
          site: b.site,
        }),
      );
    });
    const picked = (await ask(t("recoverPick"))).trim() || "1";
    const backup = /^\d+$/.test(picked) ? found[Number(picked) - 1] : undefined;
    if (!backup) throw new ContentFlurryError("CF-DOC001", { what: "backup", id: picked });
    const identity = await ask(hidden + t("recoverKey"));
    if (!(await recipientOf(identity))) throw new ContentFlurryError("CF-BAK002", {});
    const settings = readEnv(env);
    const dataDir = resolve(siteDir, settings.dataDir);
    const backupDir = join(dataDir, "backups");
    mkdirSync(backupDir, { recursive: true });
    out(t("recoverFetching"));
    const name = await fetchBackup({ store, id: backup.id, identity, backupDir });
    await recoverSite(dataDir, join(backupDir, name), ensureSecret(dataDir, settings.secret));
    out(t("recoverDone"));
    return 0;
  } catch (err) {
    throw storageProblem(err);
  }
}
