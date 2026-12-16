import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { type AgeKeys, newAgeKeys, recipientOf } from "../../security/age.ts";
import { backupPath, listBackups } from "../backups.ts";
import { openPassword, sealPassword } from "../mail.ts";
import {
  checkOffsite,
  type NewOffsiteSettings,
  newOffsiteFolder,
  type OffsiteAccount,
  type OffsiteFile,
  type OffsiteSettings,
} from "../offsite.ts";
import type { Principal } from "../permissions.ts";
import { Backups } from "./backups.ts";
import type { CdnAccount } from "./types.ts";

/** Accounts with other companies: Cloudflare's copies of pages, and storage for backups. */
export abstract class Services extends Backups {
  // ---------- content delivery network (D-129) ----------

  private cdnRow() {
    return this.db.prepare("SELECT zone, token, problem FROM cdn_settings WHERE id = 1").get() as
      | { zone: string; token: string; problem: string | null }
      | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeCdn(p: Principal): void {
    this.peopleManaging(p, "set up Cloudflare");
    this.confirmed(p, "set up Cloudflare");
  }

  /** How Cloudflare is set up, without the token, or null while it's off. */
  cdn(p: Principal): { zone: string; problem: string | null } | null {
    this.peopleManaging(p, "see how Cloudflare is set up");
    const row = this.cdnRow();
    return row ? { zone: row.zone, problem: row.problem } : null;
  }

  /** What to try before saving. An empty token means the saved one, which only ever goes to Cloudflare. */
  cdnToTry(p: Principal, siteSecret: string, input: CdnAccount): CdnAccount {
    this.mayChangeCdn(p);
    const stop = (reason: string) => new ContentFlurryError("CF-CDN001", { reason });
    const zone = input.zone.trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(zone))
      throw stop("the Zone ID has 32 characters, only numbers and the letters a to f");
    const row = this.cdnRow();
    const token =
      input.token.trim() || (row && openPassword(siteSecret, row.token, "cdn-token")) || "";
    if (!token)
      throw stop(
        row ? "paste the token again, because the saved one can't be read" : "it needs the token",
      );
    if (!/^[\w-]{20,200}$/.test(token))
      throw stop("that isn't a whole token. It has only letters, numbers, dashes and underscores");
    return { zone, token };
  }

  saveCdn(p: Principal, siteSecret: string, input: CdnAccount): void {
    const { zone, token } = this.cdnToTry(p, siteSecret, input);
    const before = this.cdnRow();
    this.tx(() => {
      this.db
        .prepare("INSERT OR REPLACE INTO cdn_settings (id, zone, token) VALUES (1, ?, ?)")
        .run(zone, sealPassword(siteSecret, token, "cdn-token"));
      this.audit(
        p,
        "cdn.save",
        "cdn",
        before ? "Changed how Cloudflare is set up" : "Let Cloudflare keep copies of pages",
      );
    });
  }

  removeCdn(p: Principal): void {
    this.peopleManaging(p, "turn Cloudflare off");
    this.tx(() => {
      this.db.exec("DELETE FROM cdn_settings");
      this.audit(p, "cdn.remove", "cdn", "Stopped letting Cloudflare keep copies of pages");
    });
  }

  /** Whether pages may be kept by Cloudflare. Asked for every page, so it doesn't open the token. */
  cdnOn(): boolean {
    return this.cdnRow() !== undefined;
  }

  /** For telling Cloudflare what changed only, never for a page. */
  cdnAccount(siteSecret: string): CdnAccount | { problem: string } | null {
    const row = this.cdnRow();
    if (!row) return null;
    const token = openPassword(siteSecret, row.token, "cdn-token");
    return token === null
      ? {
          problem:
            "The saved token can't be read, because the site's secret changed. Paste it again",
        }
      : { zone: row.zone, token };
  }

  /** Why Cloudflare couldn't be told about a change, or null once it was. */
  recordCdnProblem(problem: string | null): void {
    this.db
      .prepare("UPDATE cdn_settings SET problem = ? WHERE id = 1 AND problem IS NOT ?")
      .run(problem, problem);
  }

  // ---------- backups off the server (D-093) ----------

  private offsiteRow() {
    return this.db.prepare("SELECT * FROM offsite_settings WHERE id = 1").get() as
      | {
          endpoint: string;
          region: string;
          bucket: string;
          access_key: string;
          secret_key: string;
          folder: string;
          recipient: string | null;
          pending_recipient: string | null;
          sent_name: string | null;
          sent_at: string | null;
          problem: string | null;
        }
      | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeOffsite(p: Principal): void {
    this.peopleManaging(p, "set up backups off the server");
    this.confirmed(p, "set up backups off the server");
  }

  /** How backups off the server are set up, without any key that opens something, or null. */
  offsite(p: Principal): OffsiteSettings | null {
    this.peopleManaging(p, "see where backups go");
    return this.readOffsite();
  }

  private readOffsite(): OffsiteSettings | null {
    const row = this.offsiteRow();
    return row
      ? {
          endpoint: row.endpoint,
          region: row.region,
          bucket: row.bucket,
          accessKey: row.access_key,
          folder: row.folder,
          on: row.recipient !== null,
          sentName: row.sent_name,
          sentAt: row.sent_at,
          problem: row.problem,
        }
      : null;
  }

  /**
   * The account to try before saving: what was typed, with the saved secret key if none was. A saved
   * key is only ever used at the address it was typed for.
   */
  offsiteToTry(
    p: Principal,
    siteSecret: string,
    input: NewOffsiteSettings,
  ): Required<NewOffsiteSettings> {
    this.mayChangeOffsite(p);
    const next = checkOffsite(input);
    if (next.secretKey) return next;
    const before = this.offsiteRow();
    const saved =
      before?.endpoint === next.endpoint && before.access_key === next.accessKey
        ? openPassword(siteSecret, before.secret_key, "offsite-key")
        : null;
    if (!saved)
      throw new ContentFlurryError("CF-BAK001", {
        reason: before
          ? "type the secret key again, because the storage's address or the key's ID changed"
          : "it needs the key's secret",
      });
    return { ...next, secretKey: saved };
  }

  /** Choose where backups go, or change it. In new storage the site starts a new folder and sends everything again. */
  saveOffsite(p: Principal, siteSecret: string, input: NewOffsiteSettings, label: string): void {
    const next = this.offsiteToTry(p, siteSecret, input);
    const before = this.offsiteRow();
    const samePlace = before?.endpoint === next.endpoint && before.bucket === next.bucket;
    const sealed = sealPassword(siteSecret, next.secretKey, "offsite-key");
    this.tx(() => {
      if (samePlace)
        this.db
          .prepare(
            "UPDATE offsite_settings SET region = ?, access_key = ?, secret_key = ?, problem = NULL WHERE id = 1",
          )
          .run(next.region, next.accessKey, sealed);
      else {
        this.db.exec("DELETE FROM offsite_files");
        this.db
          .prepare(
            "INSERT OR REPLACE INTO offsite_settings (id, endpoint, region, bucket, access_key, secret_key, folder, recipient) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(
            next.endpoint,
            next.region,
            next.bucket,
            next.accessKey,
            sealed,
            newOffsiteFolder(label),
            before?.recipient ?? null,
          );
      }
      this.audit(
        p,
        "offsite.save",
        "offsite",
        `${before ? "Changed where" : "Chose where"} backups off the server go: ${next.bucket} at ${new URL(next.endpoint).host}`,
      );
    });
  }

  /**
   * Make a recovery key, to show once. Only the half that locks is kept, and it isn't used until the
   * owner types the other half back, which shows they saved it.
   */
  newRecoveryKey(p: Principal): string {
    this.mayChangeOffsite(p);
    if (!this.offsiteRow())
      throw new ContentFlurryError("CF-BAK001", { reason: "choose where they go first" });
    const keys: AgeKeys = newAgeKeys();
    this.db
      .prepare("UPDATE offsite_settings SET pending_recipient = ? WHERE id = 1")
      .run(keys.recipient);
    return keys.identity;
  }

  /**
   * Start using the new recovery key, or with `own` one they already have, from earlier backups or
   * another site. With a different key, everything is sent again to a new folder.
   */
  confirmRecoveryKey(p: Principal, typed: string, label: string, own = false): void {
    this.mayChangeOffsite(p);
    const row = this.offsiteRow();
    const recipient = recipientOf(typed);
    if (own && !recipient)
      throw new ContentFlurryError("CF-BAK001", {
        reason: "that isn't a recovery key. It starts with AGE-SECRET-KEY-1",
      });
    if (own && !row)
      throw new ContentFlurryError("CF-BAK001", { reason: "choose where they go first" });
    if (!row || !recipient || (!own && recipient !== row.pending_recipient))
      throw new ContentFlurryError("CF-BAK001", {
        reason: "that isn't the recovery key you were just shown",
      });
    // The key in use already: nothing has to be sent again.
    if (recipient === row.recipient) {
      this.db.exec("UPDATE offsite_settings SET pending_recipient = NULL WHERE id = 1");
      return;
    }
    this.tx(() => {
      this.db.exec("DELETE FROM offsite_files");
      this.db
        .prepare(
          "UPDATE offsite_settings SET recipient = ?, pending_recipient = NULL, folder = ?, sent_name = NULL, sent_at = NULL, problem = NULL WHERE id = 1",
        )
        .run(recipient, row.recipient ? newOffsiteFolder(label) : row.folder);
      this.audit(
        p,
        "offsite.key",
        "offsite",
        `${row.recipient ? "Changed" : "Saved"} the recovery key for backups off the server`,
      );
    });
  }

  /** Stop sending backups. What's already in storage stays there. */
  removeOffsite(p: Principal): void {
    this.mayChangeOffsite(p);
    this.tx(() => {
      this.db.exec("DELETE FROM offsite_settings; DELETE FROM offsite_files");
      this.audit(p, "offsite.remove", "offsite", "Stopped sending backups off the server");
    });
  }

  /** The storage account, with its key. For the sender only, never for a page. */
  offsiteAccount(siteSecret: string): OffsiteAccount | { problem: string } | null {
    const row = this.offsiteRow();
    const settings = this.readOffsite();
    if (!row || !settings) return null;
    const secretKey = openPassword(siteSecret, row.secret_key, "offsite-key");
    return secretKey === null
      ? { problem: "The saved key can't be read, because the site's secret changed. Type it again" }
      : { ...settings, secretKey, recipient: row.recipient };
  }

  /** The newest backup, if it hasn't been sent yet, and the images already there. For the sender only. */
  offsiteJob(): { name: string; dir: string; files: Map<string, OffsiteFile> } | null {
    const row = this.offsiteRow();
    if (!row?.recipient || !this.backupDir) return null;
    const newest = listBackups(this.backupDir).find((b) => b.reason !== "before-restore");
    if (!newest || (row.sent_name !== null && newest.name <= row.sent_name)) return null;
    const files = this.db
      .prepare("SELECT path, object, size, sha256 FROM offsite_files")
      .all() as unknown as OffsiteFile[];
    return {
      name: newest.name,
      dir: backupPath(this.backupDir, newest.name),
      files: new Map(files.map((f) => [f.path, f])),
    };
  }

  /** An image arrived. Remembered at once, so a sending that's cut off carries on where it was. */
  recordOffsiteFile(folder: string, file: OffsiteFile, backup: string): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.db
      .prepare(
        "INSERT OR REPLACE INTO offsite_files (path, object, size, sha256, last_in) VALUES (?, ?, ?, ?, ?)",
      )
      .run(file.path, file.object, file.size, file.sha256, backup);
  }

  /** A whole backup arrived, with these images in it. */
  recordOffsite(folder: string, name: string, paths: readonly string[]): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.tx(() => {
      const mark = this.db.prepare("UPDATE offsite_files SET last_in = ? WHERE path = ?");
      for (const path of paths) mark.run(name, path);
      this.db
        .prepare(
          "UPDATE offsite_settings SET sent_name = ?, sent_at = ?, problem = NULL WHERE id = 1",
        )
        .run(name, this.now());
    });
  }

  /** Sending didn't work. It's tried again every hour, so the owner hears only the first time. */
  recordOffsiteProblem(problem: string): void {
    const row = this.offsiteRow();
    if (!row) return;
    this.db.prepare("UPDATE offsite_settings SET problem = ? WHERE id = 1").run(problem);
    if (row.problem || !row.recipient) return;
    this.notify("site.backup_failed", {});
    this.tellOwner("problem", {
      subject: "A backup couldn't be sent off your server",
      text: `${problem}. Your site tries again every hour, and still keeps its own backups. Open Backups to check the settings.`,
      path: "/admin/backups",
    });
  }

  /** Images in storage that no backup from `oldest` on has in it, and forgetting one that was removed. */
  unusedOffsiteFiles(oldest: string): OffsiteFile[] {
    return this.db
      .prepare("SELECT path, object, size, sha256 FROM offsite_files WHERE last_in < ?")
      .all(oldest) as unknown as OffsiteFile[];
  }

  forgetOffsiteFile(object: string): void {
    this.db.prepare("DELETE FROM offsite_files WHERE object = ?").run(object);
  }
}
