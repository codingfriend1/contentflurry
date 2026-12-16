import { randomBytes } from "node:crypto";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { oneLine } from "./mail.ts";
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
