import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { isPublicAddress } from "../net/public-address.ts";
import { oneLine } from "./mail.ts";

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
  /** Empty keeps the saved one, if the storage and the key's id haven't changed. */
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

const stop = (reason: string) => new ContentFlurryError("CF-BAK001", { reason });

export function checkOffsite(input: NewOffsiteSettings): Required<Omit<NewOffsiteSettings, "secretKey">> {
  let url: URL;
  const typed = input.endpoint.trim();
  try {
    url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw stop("the storage address isn't a web address, such as https://s3.example.com");
  }
  if (url.protocol !== "https:") throw stop("the storage address has to start with https://");
  if (url.username || url.password || url.search || url.hash) throw stop("the storage address can't have a password or other extras in it");
  if (url.pathname !== "/") throw stop("the storage address has to end after the server's name. Put the bucket in its own box");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if ((isIP(host) && !isPublicAddress(host)) || !host.includes(".") || host.endsWith(".localhost"))
    throw stop("the storage address leads to this computer or a private network");
  const bucket = input.bucket.trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..")) throw stop("that isn't a bucket's name. It has small letters, numbers and dashes");
  const accessKey = input.accessKey.trim();
  if (!/^[\x21-\x7e]{1,200}$/.test(accessKey) || /[,/=]/.test(accessKey)) throw stop("that isn't a key's ID. Copy it again from your storage provider");
  // Cloudflare shows several values that look alike, and its own refusal doesn't say which is wrong.
  if (host.endsWith(".r2.cloudflarestorage.com")) {
    if (accessKey === host.split(".")[0]) throw stop("the Key ID is your Cloudflare account's ID. Use the one called Access Key ID, shown when you make an R2 token");
    if (accessKey.length !== 32)
      throw stop(`the Key ID has ${accessKey.length} characters, and Cloudflare's have 32. Use the one called Access Key ID, not the Token value or the Secret Access Key`);
    const secret = (input.secretKey ?? "").trim();
    if (secret && secret.length !== 64)
      throw stop(`the secret key has ${secret.length} characters, and Cloudflare's have 64. Use the one called Secret Access Key, not the Token value`);
  }
  const region = (input.region ?? "").trim().toLowerCase() || regionOf(host);
  if (!/^[a-z0-9-]{1,40}$/.test(region)) throw stop("that isn't a region, such as eu-west-1");
  return { endpoint: url.origin, bucket, accessKey, region };
}

/** Most providers put the region in the address. */
export function regionOf(host: string): string {
  if (host.endsWith(".r2.cloudflarestorage.com")) return "auto";
  return /(?:^|\.)s3[.-]([a-z]{2}-[a-z0-9-]+)\./.exec(host)?.[1] ?? "us-east-1";
}

/** A folder of its own, so several sites, or a site and the one before it, can share a bucket. */
export const newOffsiteFolder = (label: string): string => {
  const name = oneLine(label, 200).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `contentflurry/${name || "site"}-${randomBytes(4).toString("hex")}`;
};
