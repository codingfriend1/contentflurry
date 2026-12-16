import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneOf, under } from "../../query/compare.ts";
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
import { Backups } from "./backups.ts";
import type { CdnAccount } from "./types.ts";

/** Accounts with other companies: Cloudflare's copies of pages, and storage for backups. */
export abstract class Services extends Backups {
  // ---------- content delivery network (D-129) ----------

  private cdnRow() {
    return this.db.cdnSettings.find({ id: 1 }).only("zone", "token", "problem").first();
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeCdn(p: Principal): void {
    this.runsSite(p, "set up Cloudflare");
    this.confirmed(p, "set up Cloudflare");
  }

  /** How Cloudflare is set up, without the token, or null while it's off. */
  cdn(p: Principal): { zone: string; problem: string | null } | null {
    this.runsSite(p, "see how Cloudflare is set up");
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
      this.db.cdnSettings.put({
        id: 1,
        zone,
        token: sealPassword(siteSecret, token, "cdn-token"),
        problem: null,
      });
      this.audit(
        p,
        "cdn.save",
        "cdn",
        before ? "Changed how Cloudflare is set up" : "Let Cloudflare keep copies of pages",
      );
    });
  }

  removeCdn(p: Principal): void {
    this.runsSite(p, "turn Cloudflare off");
    this.tx(() => {
      this.db.cdnSettings.every().remove();
      this.audit(p, "cdn.remove", "cdn", "Stopped letting Cloudflare keep copies of pages");
    });
  }

  /** Whether pages may be kept by Cloudflare. Asked for every page, so it doesn't open the token. */
  cdnOn(): boolean {
    return this.cdnRow() !== null;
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
    if (this.cdnRow()?.problem !== problem) this.db.cdnSettings.find({ id: 1 }).set({ problem });
  }

  // ---------- backups off the server (D-093) ----------

  private offsiteRow() {
    return this.db.offsiteSettings.find({ id: 1 }).first();
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeOffsite(p: Principal): void {
    this.runsSite(p, "set up backups off the server");
    this.confirmed(p, "set up backups off the server");
  }

  /** How backups off the server are set up, without any key that opens something, or null. */
  offsite(p: Principal): OffsiteSettings | null {
    this.runsSite(p, "see where backups go");
    return this.readOffsite();
  }

  private readOffsite(): OffsiteSettings | null {
    const row = this.offsiteRow();
    return row
      ? {
          endpoint: row.endpoint,
          region: row.region,
          bucket: row.bucket,
          accessKey: row.accessKey,
          folder: row.folder,
          on: row.recipient !== null,
          sentName: row.sentName,
          sentAt: row.sentAt,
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
      before?.endpoint === next.endpoint && before.accessKey === next.accessKey
        ? openPassword(siteSecret, before.secretKey, "offsite-key")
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
        this.db.offsiteSettings.find({ id: 1 }).set({
          region: next.region,
          accessKey: next.accessKey,
          secretKey: sealed,
          problem: null,
        });
      else {
        this.db.offsiteFiles.every().remove();
        this.db.offsiteSettings.put({
          id: 1,
          endpoint: next.endpoint,
          region: next.region,
          bucket: next.bucket,
          accessKey: next.accessKey,
          secretKey: sealed,
          folder: newOffsiteFolder(label),
          recipient: before?.recipient ?? null,
          pendingRecipient: null,
          sentName: null,
          sentAt: null,
          problem: null,
        });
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
    this.db.offsiteSettings.find({ id: 1 }).set({ pendingRecipient: keys.recipient });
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
    if (!row || !recipient || (!own && recipient !== row.pendingRecipient))
      throw new ContentFlurryError("CF-BAK001", {
        reason: "that isn't the recovery key you were just shown",
      });
    // The key in use already: nothing has to be sent again.
    if (recipient === row.recipient) {
      this.db.offsiteSettings.find({ id: 1 }).set({ pendingRecipient: null });
      return;
    }
    this.tx(() => {
      this.db.offsiteFiles.every().remove();
      this.db.offsiteSettings.find({ id: 1 }).set({
        recipient,
        pendingRecipient: null,
        folder: row.recipient ? newOffsiteFolder(label) : row.folder,
        sentName: null,
        sentAt: null,
        problem: null,
      });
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
      this.db.offsiteSettings.every().remove();
      this.db.offsiteFiles.every().remove();
      this.audit(p, "offsite.remove", "offsite", "Stopped sending backups off the server");
    });
  }

  /** The storage account, with its key. For the sender only, never for a page. */
  offsiteAccount(siteSecret: string): OffsiteAccount | { problem: string } | null {
    const row = this.offsiteRow();
    const settings = this.readOffsite();
    if (!row || !settings) return null;
    const secretKey = openPassword(siteSecret, row.secretKey, "offsite-key");
    return secretKey === null
      ? { problem: "The saved key can't be read, because the site's secret changed. Type it again" }
      : { ...settings, secretKey, recipient: row.recipient };
  }

  /** The newest backup, if it hasn't been sent yet, and the images already there. For the sender only. */
  offsiteJob(): { name: string; dir: string; files: Map<string, OffsiteFile> } | null {
    const row = this.offsiteRow();
    if (!row?.recipient || !this.backupDir) return null;
    const newest = listBackups(this.backupDir).find((b) => b.reason !== "before-restore");
    if (!newest || (row.sentName !== null && newest.name <= row.sentName)) return null;
    const files = this.db.offsiteFiles.all();
    return {
      name: newest.name,
      dir: backupPath(this.backupDir, newest.name),
      files: new Map(files.map((f) => [f.path, f])),
    };
  }

  /** An image arrived. Remembered at once, so a sending that's cut off carries on where it was. */
  recordOffsiteFile(folder: string, file: OffsiteFile, backup: string): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.db.offsiteFiles.put({
      path: file.path,
      object: file.object,
      size: file.size,
      sha256: file.sha256,
      lastIn: backup,
    });
  }

  /** A whole backup arrived, with these images in it. */
  recordOffsite(folder: string, name: string, paths: readonly string[]): void {
    if (this.offsiteRow()?.folder !== folder) return;
    this.tx(() => {
      this.db.offsiteFiles.find({ path: oneOf([...paths]) }).set({ lastIn: name });
      this.db.offsiteSettings
        .find({ id: 1 })
        .set({ sentName: name, sentAt: this.now(), problem: null });
    });
  }

  /** Sending didn't work. It's tried again every hour, so the owner hears only the first time. */
  recordOffsiteProblem(problem: string): void {
    const row = this.offsiteRow();
    if (!row) return;
    this.db.offsiteSettings.find({ id: 1 }).set({ problem });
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
    return this.db.offsiteFiles
      .find({ lastIn: under(oldest) })
      .only("path", "object", "size", "sha256")
      .all();
  }

  forgetOffsiteFile(object: string): void {
    this.db.offsiteFiles.find({ object }).remove();
  }
}
