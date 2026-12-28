import { isIP } from "node:net";
import { isPublicAddress } from "@contentflurry/outbound";
import type { StorageProblem } from "./s3.ts";

/**
 * What each storage provider calls the things we ask for, what those look like, and what to do when
 * the storage refuses. Each one has its own words for the same four values, and shows others
 * that look alike, so one form for all of them left people guessing.
 */
export type StorageProviderId = "r2" | "b2" | "s3" | "other";
export type StorageField = "endpoint" | "region" | "bucket" | "accessKey" | "secretKey";

interface StorageProvider {
  id: StorageProviderId;
  name: string;
  /** Its own name for each value. */
  labels: Record<StorageField, string>;
  /** How many characters a value always has, where the provider keeps to that. */
  lengths: Partial<Record<StorageField, number>>;
}

export const storageProviders: Record<StorageProviderId, StorageProvider> = {
  r2: {
    id: "r2",
    name: "Cloudflare R2",
    labels: {
      endpoint: "S3 API address",
      region: "Region",
      bucket: "Bucket name",
      accessKey: "Access Key ID",
      secretKey: "Secret Access Key",
    },
    lengths: { accessKey: 32, secretKey: 64 },
  },
  b2: {
    id: "b2",
    name: "Backblaze B2",
    labels: {
      endpoint: "Endpoint",
      region: "Region",
      bucket: "Bucket name",
      accessKey: "keyID",
      secretKey: "applicationKey",
    },
    lengths: {},
  },
  s3: {
    id: "s3",
    name: "Amazon S3",
    labels: {
      endpoint: "Address",
      region: "AWS Region",
      bucket: "Bucket name",
      accessKey: "Access key ID",
      secretKey: "Secret access key",
    },
    lengths: { accessKey: 20, secretKey: 40 },
  },
  other: {
    id: "other",
    name: "Other storage",
    labels: {
      endpoint: "Address of the storage",
      region: "Region",
      bucket: "Bucket name",
      accessKey: "Key ID",
      secretKey: "Secret key",
    },
    lengths: {},
  },
};

const r2Host = /^([a-z0-9]+)(?:\.(eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/;
const b2Host = /^s3\.([a-z]{2}-[a-z]+-\d{3})\.backblazeb2\.com$/;
const s3Host = /^s3[.-]([a-z]{2}(?:-[a-z]+)+-\d{1,2})\.amazonaws\.com$/;

export function storageProviderOf(endpoint: string): StorageProviderId {
  const host = URL.canParse(endpoint) ? new URL(endpoint).hostname : "";
  return host.endsWith(".r2.cloudflarestorage.com")
    ? "r2"
    : host.endsWith(".backblazeb2.com")
      ? "b2"
      : s3Host.test(host)
        ? "s3"
        : "other";
}

/** Most providers put the region in the address. */
function regionOf(host: string): string {
  if (host.endsWith(".r2.cloudflarestorage.com")) return "auto";
  return /(?:^|\.)s3[.-]([a-z]{2}-[a-z0-9-]+)\./.exec(host)?.[1] ?? "us-east-1";
}

/** What someone types to say where their storage is. */
export interface TypedStorage {
  endpoint: string;
  bucket: string;
  accessKey: string;
  /** Left out or empty where a saved one is kept. */
  secretKey?: string;
  /** Empty works it out from the address. */
  region?: string;
}

interface CheckedStorage {
  settings: Required<TypedStorage>;
  /** What's wrong with each value, as whole sentences that say what to do. Empty when all is well. */
  problems: Partial<Record<StorageField, string>>;
}

/**
 * Tidy what was typed and say everything that's wrong with it at once. What's harmless is put right
 * instead: spaces around a value, an address without https, an address with the bucket in it.
 * `secretKey` may be empty here; whether a saved one can be used is for the caller to say.
 */
export function checkStorage(typed: TypedStorage, provider?: StorageProviderId): CheckedStorage {
  const clean = (value: string | undefined) => (value ?? "").trim();
  let endpoint = clean(typed.endpoint);
  let region = clean(typed.region).toLowerCase();
  let bucket = clean(typed.bucket);
  const accessKey = clean(typed.accessKey);
  const secretKey = clean(typed.secretKey);
  const problems: CheckedStorage["problems"] = {};

  if (provider === "r2" && /^[0-9a-f]{32}$/i.test(endpoint))
    endpoint = `${endpoint}.r2.cloudflarestorage.com`;
  if (provider === "s3") {
    if (!region)
      problems.region =
        "Choose the region your bucket is in. Amazon shows it next to the bucket's name.";
    else if (!/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(region))
      problems.region =
        "That isn't a region's code. It looks like eu-west-1, and Amazon shows it next to the bucket's name.";
    endpoint = problems.region ? "" : `https://s3.${region}.amazonaws.com`;
  }

  let host = "";
  if (!(provider === "s3")) {
    const found = readAddress(endpoint, provider);
    if ("problem" in found) problems.endpoint = found.problem;
    else {
      host = found.url.hostname.replace(/^\[|\]$/g, "");
      let inAddress = decodeURIComponent(found.url.pathname).replace(/^\/+|\/+$/g, "");
      // Backblaze and Amazon also write it as bucket.s3.region…
      const before =
        /^([a-z0-9][a-z0-9.-]*)\.(s3\.[a-z0-9-]+\.(?:backblazeb2|amazonaws)\.com)$/.exec(host);
      if (before?.[1] && before[2]) [inAddress, host] = [before[1], before[2]];
      endpoint = `https://${host.includes(":") ? `[${host}]` : host}${found.url.port ? `:${found.url.port}` : ""}`;
      if (inAddress && !bucket) bucket = inAddress;
      if (inAddress && inAddress !== bucket)
        problems.endpoint = `This address ends with “${inAddress.slice(0, 80)}”, but the bucket's name is “${bucket.slice(0, 80)}”. Check which is right, then correct the other.`;
      else problems.endpoint = addressProblem(host, provider) ?? "";
      if (!problems.endpoint) delete problems.endpoint;
    }
  } else host = endpoint ? new URL(endpoint).hostname : "";
  const kind = provider && provider !== "other" ? provider : storageProviderOf(endpoint);
  const { labels } = storageProviders[kind];

  if (!bucket) problems.bucket = "Type your bucket's name, exactly as your provider shows it.";
  else if (/[A-Z\s_]/.test(bucket))
    problems.bucket =
      "A bucket's name has only small letters, numbers and dashes. Copy it from your provider, since it isn't the same as its title.";
  else if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes(".."))
    problems.bucket =
      "That isn't a bucket's name. It has 3 to 63 small letters, numbers and dashes, and starts and ends with a letter or number.";

  const idProblem = keyIdProblem(kind, accessKey, host);
  if (idProblem) problems.accessKey = idProblem;
  if (secretKey) {
    const secretProblem = secretKeyProblem(kind, secretKey, accessKey);
    if (secretProblem) problems.secretKey = secretProblem;
  }

  if (provider !== "s3") {
    region ||= regionOf(host);
    if (!/^[a-z0-9-]{1,40}$/.test(region))
      problems.region =
        "That isn't a region's code, such as eu-west-1. Leave it empty if your provider doesn't give one.";
  }
  if (!endpoint && !problems.endpoint && !problems.region)
    problems.endpoint = `Copy the ${labels.endpoint} from your provider.`;
  return { settings: { endpoint, region, bucket, accessKey, secretKey }, problems };
}

function readAddress(
  typed: string,
  provider?: StorageProviderId,
): { url: URL } | { problem: string } {
  const example =
    provider === "r2"
      ? "It ends in r2.cloudflarestorage.com, and Cloudflare shows it with the new token and on the R2 Overview page."
      : provider === "b2"
        ? "It looks like s3.us-west-004.backblazeb2.com, and Backblaze shows it as “Endpoint” with your bucket."
        : "It looks like https://s3.example.com.";
  if (!typed) return { problem: `Paste the address of your storage. ${example}` };
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (/\s/.test(typed) || !URL.canParse(full))
    return { problem: `That isn't a web address. ${example}` };
  const url = new URL(full);
  if (url.protocol !== "https:")
    return {
      problem:
        "The address has to start with https://, so backups travel over a secure connection.",
    };
  if (url.username || url.password || url.search || url.hash)
    return {
      problem: `The address has extra parts in it. Copy only the address itself. ${example}`,
    };
  return { url };
}

function addressProblem(host: string, provider?: StorageProviderId): string | undefined {
  if ((isIP(host) && !isPublicAddress(host)) || !host.includes(".") || host.endsWith(".localhost"))
    return "This address leads to this computer or a private network. Backups can only go to storage on the internet.";
  const r2 = provider === "r2" || host.endsWith(".r2.cloudflarestorage.com");
  if (r2 && host.endsWith(".r2.dev"))
    return "This is your bucket's public address, which can't store backups. Use the S3 API address, which ends in r2.cloudflarestorage.com.";
  if (r2 && host === "dash.cloudflare.com")
    return "This is the address of Cloudflare's website. Use the S3 API address, which ends in r2.cloudflarestorage.com.";
  if (r2 && !host.endsWith(".r2.cloudflarestorage.com"))
    return "This isn't an R2 address. Use the S3 API address, which ends in r2.cloudflarestorage.com.";
  if (r2) {
    const account = r2Host.exec(host)?.[1];
    if (!account)
      return "Something is missing from this address. It has your account's ID, then .r2.cloudflarestorage.com.";
    if (!/^[0-9a-f]{32}$/.test(account))
      return `The part before .r2.cloudflarestorage.com has to be your account's ID, which has 32 characters. This one has ${account.length}, so copy the whole address again.`;
  }
  if (provider === "b2" && !b2Host.test(host))
    return "This isn't a Backblaze address. Use the “Endpoint” shown with your bucket, such as s3.us-west-004.backblazeb2.com.";
  return undefined;
}

const characters = (n: number) => `${n} character${n === 1 ? "" : "s"}`;

function keyIdProblem(kind: StorageProviderId, id: string, host: string): string | undefined {
  const { labels, name } = storageProviders[kind];
  if (!id)
    return `Paste the ${labels.accessKey}. ${name === "Other storage" ? "Your provider" : name} shows it when you make the key.`;
  if (kind === "r2") {
    if (id === r2Host.exec(host)?.[1])
      return "This is your account's ID, the same as at the start of the address. Use the Access Key ID, which Cloudflare shows when you create an R2 token.";
    if (id.length === 64)
      return "This looks like the Secret Access Key, which goes in the box below. The Access Key ID has 32 characters and is shown just above it.";
    if (id.length !== 32)
      return `This has ${characters(id.length)}, but an Access Key ID has 32. Don't use the Token value, which Cloudflare shows first. The Access Key ID is further down, under the part for S3 clients.`;
  }
  if (kind === "b2") {
    if (/^K\d{3}/.test(id))
      return "This looks like the applicationKey, which goes in the box below. The keyID is shown just above it.";
    if (/^[0-9a-f]{12}$/i.test(id))
      return "This is the master key's ID, and the master key doesn't work here. Choose Add a New Application Key, and use the keyID it gives you.";
  }
  if (kind === "s3") {
    if (id.length === 40)
      return "This looks like the Secret access key, which goes in the box below. The Access key ID starts with AKIA.";
    if (id.startsWith("ASIA"))
      return "This is a temporary key, so backups would stop within hours. Create an access key for an IAM user. Its ID starts with AKIA.";
    if (!/^AKIA[A-Z0-9]{12,}$/.test(id))
      return "This isn't an Access key ID. It starts with AKIA and usually has 20 characters.";
  }
  if (!/^[\x21-\x7e]{1,200}$/.test(id) || /[,/=]/.test(id))
    return `This isn't a ${labels.accessKey}: it has characters that don't belong in one. Copy it again, or check that it isn't the ${labels.secretKey}.`;
  return undefined;
}

function secretKeyProblem(kind: StorageProviderId, secret: string, id: string): string | undefined {
  const { labels } = storageProviders[kind];
  if (secret === id)
    return `This is the same as the ${labels.accessKey}. Paste the ${labels.secretKey} here.`;
  if (kind === "r2" && secret.length !== 64)
    return `This has ${characters(secret.length)}, but a Secret Access Key has 64. Don't use the Token value, which Cloudflare shows first. If you didn't save the secret, create a new token, because Cloudflare shows it only once.`;
  if (kind === "s3" && secret.length !== 40)
    return `This has ${characters(secret.length)}, but a Secret access key has 40. If you didn't save it, create a new access key, because Amazon shows it only once.`;
  if (!/^[\x21-\x7e]{1,1000}$/.test(secret))
    return `This isn't a ${labels.secretKey}: it has spaces or other characters that don't belong in one. Copy it again.`;
  return undefined;
}

/** What went wrong when the storage was tried, in a form that can be explained for each provider. */
export interface StorageTrouble {
  kind: StorageProblem;
  /** What was being done when it happened. */
  step: "write" | "read" | "list";
  /** In plain words, with the provider's own code, for looking it up. */
  said: string;
  /** The region the storage says it's in. */
  region?: string;
}

/** Which box to look at, what's wrong and what to do about it. */
export function explainTrouble(
  trouble: StorageTrouble,
  settings: { endpoint: string; bucket: string },
  provider: StorageProviderId,
): { field: StorageField | null; text: string } {
  const { labels, name } = storageProviders[provider];
  const who = provider === "other" ? "Your provider" : name;
  const { bucket } = settings;
  const newKey = {
    r2: "create a new token with Object Read & Write, applied to this bucket",
    b2: "add a new application key with Read and Write access to this bucket",
    s3: "check the policy from step 2 is attached to the user, with this bucket's name in it",
    other: "make a new key that can read and write in this bucket",
  }[provider];
  switch (trouble.kind) {
    case "keyId":
      return {
        field: "accessKey",
        text: `${who} doesn't know this ${labels.accessKey}. Copy it again. If the key was deleted or has expired, ${provider === "s3" ? "create a new access key" : newKey}.`,
      };
    case "secret":
      return {
        field: "secretKey",
        text: `The ${labels.secretKey} doesn't belong to this ${labels.accessKey}. Paste both again from the same key. If you didn't save the secret, make a new key, because it's shown only once.`,
      };
    case "region":
      return provider === "s3" || provider === "other"
        ? {
            field: "region",
            text: trouble.region
              ? `Your bucket is in ${trouble.region}. Use that as the region.`
              : "The bucket isn't in this region. Your provider shows the region next to the bucket's name.",
          }
        : {
            field: "endpoint",
            text: `The bucket isn't at this address. Copy the ${labels.endpoint} shown with your bucket.`,
          };
    case "bucket":
      return {
        field: "bucket",
        text: `There's no bucket called “${bucket}” here. Check the spelling.${
          provider === "r2"
            ? " If you chose a jurisdiction when you made the bucket, the address needs it too, such as .eu before .r2.cloudflarestorage.com."
            : provider === "b2"
              ? " Also check that the Endpoint is the one shown with this bucket."
              : ""
        }`,
      };
    case "refused":
      return {
        field: null,
        text: `The key works, but it isn't allowed to ${{ write: "save files", read: "read files back", list: "see what's stored" }[trouble.step]} in “${bucket}”. Check that the bucket's name is right. If it is, ${newKey}, and paste its values here.`,
      };
    case "address":
      return {
        field: provider === "s3" ? "region" : "endpoint",
        text:
          provider === "r2"
            ? "Cloudflare doesn't answer at this address. The account's ID at the start is probably wrong, so copy the whole address again."
            : `Nothing answers at this address. Copy the ${provider === "s3" ? labels.region : labels.endpoint} again from your provider.`,
      };
    case "clock":
      return {
        field: null,
        text: "The clock on the server your site runs on is wrong, so the storage refuses its requests. Set the server's time to update automatically, then try again.",
      };
    case "busy":
      return {
        field: null,
        text: `${who} isn't answering properly right now. Your settings may well be right. Wait a few minutes, then try again.`,
      };
    default:
      return {
        field: null,
        text: `${trouble.said}. Check each value against what ${who === "Your provider" ? "your provider" : who} shows, then try again.`,
      };
  }
}
