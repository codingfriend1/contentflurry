import { randomBytes } from "node:crypto";
import type { Principal } from "../access/principal.ts";
import { part } from "../collections/settings.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type AgeKeys, newAgeKeys, recipientOf } from "../security/age.ts";
import { openPassword, sealPassword } from "../security/sealed-password.ts";
import { backupPath, listBackups } from "./backups/files.ts";
import { oneLine } from "./mail.ts";
import type { BrokerHost } from "./members.ts";
import {
  checkStorage,
  type StorageField,
  storageProviderOf,
  storageProviders,
} from "./storage-providers.ts";

/**
 * Backups kept off the server (D-093), in S3-compatible storage the owner has an account with. The
 * server holds only the key that locks them; the recovery key that opens them is shown once. This is
 * the part that remembers things. Sending and fetching are in the server package.
 */
export interface OffsiteSettings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  /** The folder in the bucket this site writes to. */
  folder: string;
  /** Whether the owner has shown they saved the recovery key. Nothing is sent before that. */
  on: boolean;
  /** The last backup that arrived, and when. */
  sentName: string | null;
  sentAt: string | null;
  /** Why the last try didn't work, or null when it did. */
  problem: string | null;
}

export interface NewOffsiteSettings {
  endpoint: string;
  bucket: string;
  accessKey: string;
  /** Empty keeps the saved one, if the storage's address and the key's id haven't changed. */
  secretKey?: string;
  /** Empty works it out from the address. */
  region?: string;
}

/** What's needed to send and fetch: never shown in the admin. */
export interface OffsiteAccount extends OffsiteSettings {
  secretKey: string;
  /** Locks backups. Null until the owner has saved their recovery key. */
  recipient: string | null;
}

/** An image already in storage. It's sent once, and later backups point to it. */
export interface OffsiteFile {
  path: string;
  object: string;
  size: number;
  sha256: string;
}

/** The same checks as the form, for every other way in. Says the first thing that's wrong. */
export function checkOffsite(input: NewOffsiteSettings): Required<NewOffsiteSettings> {
  const { settings, problems } = checkStorage(input);
  const [wrong] = Object.entries(problems) as [StorageField, string][];
  if (wrong) {
    const label = storageProviders[storageProviderOf(settings.endpoint)].labels[wrong[0]];
    throw new ContentFlurryError("CF-BAK001", {
      reason: `${label}: ${wrong[1].replace(/\.$/, "")}`,
    });
  }
  return settings;
}

/** A folder of its own, so several sites, or a site and the one before it, can share a bucket. */
export const newOffsiteFolder = (label: string): string => {
  const name = oneLine(label, 200)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `contentflurry/${name || "site"}-${randomBytes(4).toString("hex")}`;
};

interface OffsiteHost extends BrokerHost {
  backupDir: string | undefined;
  /** Sending stopped working. Told once, until it works again. */
  failing(problem: string): void;
}

/** Where copies of backups are sent. */
export class Offsite {
  private readonly host: OffsiteHost;

  constructor(host: OffsiteHost) {
    this.host = host;
  }

  /** The settings, asked as `p`: their roles decide, and setting backups up asks for their passkey. */
  private settings(p: Principal) {
    return part(this.host.asPerson(p).content.settings, "offsite");
  }

  /** Stops unless `p` may set up backups off the server, before anything slow such as trying the storage. */
  checkMayChange(p: Principal): void {
    // Any account at all: what matters is that one would be set up.
    this.host.asPerson(p).content.settings.checkChange({ offsite: {} as never });
  }

  /** How backups off the server are set up, without any key that opens something, or null. */
  get(p: Principal): OffsiteSettings | null {
    return this.read(this.settings(p).get());
  }

  /**
   * The account to try before saving: what was typed, with the saved secret key if none was. A saved
   * key is only ever used at the address it was typed for.
   */
  toTry(p: Principal, siteSecret: string, input: NewOffsiteSettings): Required<NewOffsiteSettings> {
    this.checkMayChange(p);
    const next = checkOffsite(input);
    if (next.secretKey) return next;
    const before = this.row();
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
  save(p: Principal, siteSecret: string, input: NewOffsiteSettings, label: string): void {
    const next = this.toTry(p, siteSecret, input);
    const offsite = this.settings(p);
    const before = offsite.get();
    const samePlace = before?.endpoint === next.endpoint && before.bucket === next.bucket;
    const sealed = sealPassword(siteSecret, next.secretKey, "offsite-key");
    this.host.change(() => {
      if (samePlace)
        offsite.set({
          region: next.region,
          accessKey: next.accessKey,
          secretKey: sealed,
          problem: null,
        });
      else {
        this.host.db.offsiteFiles.every().remove();
        offsite.save({
          endpoint: next.endpoint,
          region: next.region,
          bucket: next.bucket,
          accessKey: next.accessKey,
          secretKey: sealed,
          folder: newOffsiteFolder(label),
          recipient: before?.recipient ?? null,
        });
      }
      this.host.audit(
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
  async newKey(p: Principal): Promise<string> {
    this.checkMayChange(p);
    if (!this.row())
      throw new ContentFlurryError("CF-BAK001", { reason: "choose where they go first" });
    const keys: AgeKeys = await newAgeKeys();
    this.settings(p).set({ pendingRecipient: keys.recipient });
    return keys.identity;
  }

  /**
   * Start using the new recovery key, or with `own` one they already have, from earlier backups or
   * another site. With a different key, everything is sent again to a new folder.
   */
  async confirmKey(p: Principal, typed: string, label: string, own = false): Promise<void> {
    this.checkMayChange(p);
    const recipient = await recipientOf(typed);
    const row = this.row();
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
      this.settings(p).set({ pendingRecipient: null });
      return;
    }
    this.host.change(() => {
      this.host.db.offsiteFiles.every().remove();
      this.settings(p).set({
        recipient,
        pendingRecipient: null,
        folder: row.recipient ? newOffsiteFolder(label) : row.folder,
        sentName: null,
        sentAt: null,
        problem: null,
      });
      this.host.audit(
        p,
        "offsite.key",
        "offsite",
        `${row.recipient ? "Changed" : "Saved"} the recovery key for backups off the server`,
      );
    });
  }

  /** Stop sending backups. What's already in storage stays there. */
  remove(p: Principal): void {
    // Stopping them asks for a passkey too, so a stolen sign-in can't quietly end the backups.
    this.checkMayChange(p);
    this.host.change(() => {
      this.settings(p).remove();
      this.host.db.offsiteFiles.every().remove();
      this.host.audit(p, "offsite.remove", "offsite", "Stopped sending backups off the server");
    });
  }

  /** The storage account, with its key. For the sender only, never for a page. */
  account(siteSecret: string): OffsiteAccount | { problem: string } | null {
    const row = this.row();
    const settings = this.read(row);
    if (!row || !settings) return null;
    const secretKey = openPassword(siteSecret, row.secretKey, "offsite-key");
    return secretKey === null
      ? { problem: "The saved key can't be read, because the site's secret changed. Type it again" }
      : { ...settings, secretKey, recipient: row.recipient };
  }

  /** The newest backup, if it hasn't been sent yet, and the images already there. For the sender only. */
  next(): { name: string; dir: string; files: Map<string, OffsiteFile> } | null {
    const row = this.row();
    if (!row?.recipient || !this.host.backupDir) return null;
    const newest = listBackups(this.host.backupDir).find((b) => b.reason !== "before-restore");
    if (!newest || (row.sentName !== null && newest.name <= row.sentName)) return null;
    const files = this.host.db.offsiteFiles.all();
    return {
      name: newest.name,
      dir: backupPath(this.host.backupDir, newest.name),
      files: new Map(files.map((f) => [f.path, f])),
    };
  }

  /** An image arrived. Remembered at once, so a sending that's cut off carries on where it was. */
  sentFile(folder: string, file: OffsiteFile, backup: string): void {
    if (this.row()?.folder !== folder) return;
    this.host.db.offsiteFiles.put({
      path: file.path,
      object: file.object,
      size: file.size,
      sha256: file.sha256,
      lastIn: backup,
    });
  }

  /** A whole backup arrived, with these images in it. */
  sent(folder: string, name: string, paths: readonly string[]): void {
    if (this.row()?.folder !== folder) return;
    this.host.tx(() => {
      this.host.db.offsiteFiles.find({ path: { $in: [...paths] } }).set({ lastIn: name });
      part(this.host.db, "offsite").set({ sentName: name, sentAt: this.host.now(), problem: null });
    });
  }

  /** Sending didn't work. It's tried again every hour, so the owner hears only the first time. */
  failed(problem: string): void {
    const row = this.row();
    if (!row) return;
    part(this.host.db, "offsite").set({ problem });
    if (row.problem || !row.recipient) return;
    this.host.failing(problem);
  }

  /** Images in storage that no backup from `oldest` on has in it, and forgetting one that was removed. */
  unusedFiles(oldest: string): OffsiteFile[] {
    return this.host.db.offsiteFiles
      .find({ lastIn: { $lt: oldest } })
      .only("path", "object", "size", "sha256")
      .all();
  }

  forgetFile(object: string): void {
    this.host.db.offsiteFiles.find({ object }).remove();
  }

  private read(row: ReturnType<Offsite["row"]>): OffsiteSettings | null {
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

  private row() {
    return part(this.host.db, "offsite").get();
  }
}
