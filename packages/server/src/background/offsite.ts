import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  type BackupInfo,
  type Broker,
  backupDatabase,
  ContentFlurryError,
  errorFields,
  type Logger,
  type OffsiteAccount,
  type OffsiteFile,
  oldBackups,
  type Principal,
  readBackupName,
} from "@contentflurry/core";
import { AgeError, ageDecrypt, ageEncrypt } from "@contentflurry/security";
import {
  type S3,
  type S3Account,
  type S3Options,
  StorageError,
  type StorageTrouble,
  s3,
} from "@contentflurry/storage";

/**
 * Backups off the server (D-093). Every file is locked in the age format before it leaves:
 *
 *   contentflurry/<site>/backups/<name>.json.age   what's in the backup; written last
 *   contentflurry/<site>/data/<name>.db.age        the database
 *   contentflurry/<site>/media/<random>.age        each image, once
 *
 * The first holds the size and SHA-256 of every other file, so storage can't swap one for another.
 */
interface Contents {
  format: 2;
  name: string;
  createdAt: string;
  documents: number;
  database: OffsiteFile;
  media: OffsiteFile[];
}

const atOnce = 4;

interface StoredBackup {
  /** The site's folder in the bucket and the backup's name, such as `example-com-1a2b3c4d/2026-…`. */
  id: string;
  site: string;
  name: string;
  createdAt: string;
  reason: BackupInfo["reason"];
}

/** Try an account: write a small file, read it back, look at the list, and remove it. */
async function tryStorage(store: S3): Promise<StorageTrouble | null> {
  const key = `contentflurry/check-${randomUUID()}`;
  const text = "ContentFlurry was here to check that backups can be kept.";
  let step: StorageTrouble["step"] = "write";
  try {
    await store.put(key, bytes(Buffer.from(text)));
    step = "read";
    const found = createHash("sha256");
    for await (const part of await store.get(key)) found.update(part);
    if (found.digest("hex") !== sha256(Buffer.from(text)))
      throw new StorageError(
        "The storage gave back something else than it was given",
        200,
        "other",
      );
    step = "list";
    await store.list("contentflurry/check-");
  } catch (err) {
    const known = asStorageError(err);
    if (!known) throw err;
    const { kind, message: said, region } = known;
    return { kind, step, said, ...(region ? { region } : {}) };
  } finally {
    // A key that can't delete is fine, and safer: a break-in here couldn't remove old backups.
    if (step !== "write") await store.remove(key).catch(() => {});
  }
  return null;
}

/** Send one backup folder. `known` are the images already there. */
async function sendBackup(options: {
  store: S3;
  folder: string;
  recipient: string;
  name: string;
  dir: string;
  known: ReadonlyMap<string, OffsiteFile>;
  sent: (file: OffsiteFile) => void;
}): Promise<string[]> {
  const { store, folder, recipient, name, dir } = options;
  const temp = mkdtempSync(join(tmpdir(), "cf-offsite-"));
  const send = async (file: string, path: string, object: string): Promise<OffsiteFile> => {
    const locked = join(temp, randomUUID());
    const plain = meter();
    const outside = meter();
    try {
      await pipeline(
        createReadStream(file),
        plain.stream,
        (source: AsyncIterable<Buffer>) => ageEncrypt(source, recipient),
        outside.stream,
        createWriteStream(locked, { mode: 0o600 }),
      );
      await store.put(object, {
        size: outside.size(),
        sha256: outside.sha256(),
        open: () => createReadStream(locked),
      });
    } finally {
      rmSync(locked, { force: true });
    }
    return { path, object, size: plain.size(), sha256: plain.sha256() };
  };
  try {
    const media = filesIn(join(dir, "media"));
    const files = new Map<string, OffsiteFile>();
    const waiting = [...media];
    const worker = async () => {
      for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
        const file = join(dir, "media", path);
        const before = options.known.get(path);
        if (before && (await isSame(file, before))) {
          files.set(path, before);
          continue;
        }
        const done = await send(file, path, `${folder}/media/${randomUUID()}.age`);
        options.sent(done);
        files.set(path, done);
      }
    };
    await allOrStop(Array.from({ length: atOnce }, worker), () => {
      waiting.length = 0;
    });
    const database = await send(
      join(dir, backupDatabase),
      backupDatabase,
      `${folder}/data/${name}.db.age`,
    );
    const info = JSON.parse(readFileSync(join(dir, "backup.json"), "utf8")) as BackupInfo;
    const contents: Contents = {
      format: 2,
      name,
      createdAt: info.createdAt,
      documents: info.documents,
      database,
      media: media.map((p) => files.get(p) as OffsiteFile),
    };
    const listFile = join(temp, "contents.json");
    writeFileSync(listFile, JSON.stringify(contents));
    await send(listFile, "contents.json", `${folder}/backups/${name}.json.age`);
    return media;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The whole backups in the bucket, newest first, from this site and any other with a folder there. */
export async function storedBackups(store: S3, folder?: string): Promise<StoredBackup[]> {
  const folders = folder ? [`${folder}/`] : await store.list("contentflurry/", true);
  const found: StoredBackup[] = [];
  for (const f of folders) {
    const site = /^contentflurry\/([a-z0-9-]{1,60})\/$/.exec(f)?.[1];
    if (!site) continue;
    for (const key of await store.list(`${f}backups/`)) {
      const info = readBackupName(key.slice(`${f}backups/`.length).replace(/\.json\.age$/, ""));
      if (info && key.endsWith(".json.age"))
        found.push({ id: `${site}/${info.name}`, site, ...info });
    }
  }
  return found.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/**
 * Bring a backup back into the site's `backups` folder, where it can be restored like any other.
 * Everything is checked against its list before the folder gets its real name.
 */
export async function fetchBackup(options: {
  store: S3;
  id: string;
  identity: string;
  backupDir: string;
  /** The site's images now: ones that are the same aren't fetched again. */
  mediaDir?: string | undefined;
}): Promise<string> {
  const { store, identity, backupDir, mediaDir } = options;
  const [, site, name] = /^([a-z0-9-]{1,60})\/([0-9A-Za-z-]+)$/.exec(options.id) ?? [];
  if (!site || !name || !readBackupName(name))
    throw new ContentFlurryError("CF-DOC001", { what: "backup", id: options.id });
  const folder = `contentflurry/${site}`;
  const parts: Buffer[] = [];
  try {
    for await (const part of ageDecrypt(
      await store.get(`${folder}/backups/${name}.json.age`),
      identity,
    ))
      parts.push(part);
  } catch (err) {
    if (err instanceof AgeError) throw new ContentFlurryError("CF-BAK002", {});
    throw err;
  }
  const contents = JSON.parse(Buffer.concat(parts).toString("utf8")) as Contents;
  if (contents.format !== 2 || contents.name !== name)
    throw new StorageError(
      "The backup was made by another version of ContentFlurry, or was changed",
    );

  // It may still be here. One with the same name can also be another backup, made by another site in
  // the same second, so then this one gets the next free name.
  let info = readBackupName(name) as Pick<BackupInfo, "name" | "createdAt" | "reason">;
  while (existsSync(join(backupDir, info.name))) {
    if (await isSame(join(backupDir, info.name, backupDatabase), contents.database))
      return info.name;
    const createdAt = new Date(Date.parse(info.createdAt) + 1000).toISOString();
    info = {
      ...info,
      createdAt,
      name: `${createdAt.slice(0, 19).replaceAll(":", "-")}Z-${info.reason}`,
    };
  }
  const dir = join(backupDir, info.name);
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const fetch = async (file: OffsiteFile, to: string) => {
    if (!file.object.startsWith(`${folder}/`)) throw changed();
    mkdirSync(dirname(to), { recursive: true });
    const plain = meter();
    await pipeline(
      ageDecrypt(await store.get(file.object), identity),
      plain.stream,
      createWriteStream(to),
    );
    if (plain.size() !== file.size || plain.sha256() !== file.sha256) throw changed();
  };
  try {
    await fetch(contents.database, join(partial, backupDatabase));
    const waiting = [...contents.media];
    const worker = async () => {
      for (let file = waiting.shift(); file; file = waiting.shift()) {
        const to = join(partial, "media", file.path);
        // The list is ours and signed for by the key, but a path is still never trusted to stay inside.
        const inside = relative(join(partial, "media"), to);
        if (!inside || inside.startsWith("..") || inside.includes("\0")) throw changed();
        const here = mediaDir && join(mediaDir, file.path);
        if (here && (await isSame(here, file))) {
          mkdirSync(dirname(to), { recursive: true });
          try {
            linkSync(here, to);
          } catch {
            copyFileSync(here, to);
          }
        } else await fetch(file, to);
      }
    };
    await allOrStop(Array.from({ length: atOnce }, worker), () => {
      waiting.length = 0;
    });
    const made: BackupInfo = {
      ...info,
      documents: contents.documents,
      mediaFiles: contents.media.length,
    };
    writeFileSync(join(partial, "backup.json"), `${JSON.stringify(made, null, 2)}\n`);
    renameSync(partial, dir);
    return info.name;
  } catch (err) {
    rmSync(partial, { recursive: true, force: true });
    throw err instanceof AgeError ? changed() : err;
  }
}

/** Any failure with storage, as an error fit to show. */
export const storageProblem = (err: unknown) => {
  const found = asStorageError(err);
  return found
    ? new ContentFlurryError("CF-BAK003", {
        reason: `${found.message.charAt(0).toLowerCase()}${found.message.slice(1)}`,
      })
    : err;
};

const asStorageError = (err: unknown): StorageError | undefined => {
  if (err instanceof StorageError) return err;
  const code = String((err as NodeJS.ErrnoException)?.code ?? "");
  return /^(ECONN|ETIMEDOUT|EPIPE|ERR_STREAM_PREMATURE_CLOSE)/.test(code)
    ? new StorageError("The connection to the storage was cut off")
    : undefined;
};

export interface Offsite {
  /** Whether a backup is on its way right now. */
  sending(): boolean;
  /** Send the newest backup if it isn't there yet. */
  send(): Promise<void>;
  /** Try an account before it's saved. Says what's wrong, if anything. */
  check(account: S3Account): Promise<StorageTrouble | null>;
  list(): Promise<StoredBackup[]>;
  /** Fetch a backup for someone who may restore it. Returns its name. */
  fetch(p: Principal, id: string, identity: string): Promise<string>;
  stop(): void;
}

export function startOffsite(options: {
  broker: Broker;
  secret: string;
  log: Logger;
  s3?: S3Options;
}): Offsite {
  const { broker, log } = options;
  const stopping = new AbortController();
  let job: Promise<void> | undefined;
  const open = (account: S3Account) => s3(account, { ...options.s3, signal: stopping.signal });
  const account = (): OffsiteAccount => {
    const found = broker.offsite.account(options.secret);
    if (!found) throw new StorageError("It isn't set up");
    if (!("folder" in found)) throw new StorageError(found.problem);
    return found;
  };

  const sendNow = async () => {
    const next = broker.offsite.next();
    if (!next || stopping.signal.aborted) return;
    const to = account();
    if (!to.recipient) return;
    const store = open(to);
    const { folder } = to;
    const paths = await sendBackup({
      store,
      folder,
      recipient: to.recipient,
      name: next.name,
      dir: next.dir,
      known: next.files,
      sent: (file) => broker.offsite.sentFile(folder, file, next.name),
    });
    if (stopping.signal.aborted) return;
    broker.offsite.sent(folder, next.name, paths);
    log.info("Sent a backup off the server", { backup: next.name, files: paths.length });
    await clearOut(store, folder).catch((err: unknown) =>
      // The backup is safe; a key that can't delete only means old ones stay.
      log.info("Old backups stay in storage", {
        why: err instanceof Error ? err.message : "unknown",
      }),
    );
  };
  const clearOut = async (store: S3, folder: string) => {
    const there = await storedBackups(store, folder);
    const old = new Set(oldBackups(there));
    for (const name of old) {
      await store.remove(`${folder}/backups/${name}.json.age`);
      await store.remove(`${folder}/data/${name}.db.age`);
    }
    const oldest = there.filter((b) => !old.has(b.name)).at(-1);
    if (!oldest) return;
    for (const file of broker.offsite.unusedFiles(oldest.name)) {
      await store.remove(file.object);
      broker.offsite.forgetFile(file.object);
    }
  };

  return {
    sending: () => job !== undefined,
    send() {
      job ??= sendNow()
        .catch((err: unknown) => {
          if (stopping.signal.aborted) return;
          const known = asStorageError(err);
          const why = known?.message ?? "Something went wrong on this server. See Errors";
          if (!known) log.error("Sending a backup off the server failed", errorFields(err));
          else log.warn("A backup couldn't be sent off the server", { why });
          broker.offsite.failed(why);
        })
        .finally(() => {
          job = undefined;
        });
      return job;
    },
    // Someone is waiting for the answer, so this gives up sooner than sending does.
    check: (to) => tryStorage(s3(to, { idleMs: 15_000, ...options.s3, signal: stopping.signal })),
    async list() {
      try {
        return await storedBackups(open(account()));
      } catch (err) {
        throw storageProblem(err);
      }
    },
    async fetch(p, id, identity) {
      const dirs = broker.backups.folder(p);
      try {
        return await fetchBackup({ store: open(account()), id, identity, ...dirs });
      } catch (err) {
        throw storageProblem(err);
      }
    },
    stop: () => stopping.abort(),
  };
}

const changed = () => new StorageError("A file in the backup is damaged or was changed");
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const bytes = (data: Buffer) => ({
  size: data.length,
  sha256: sha256(data),
  open: () => Readable.from([data]),
});

/** Passes data through, and knows its size and SHA-256 afterwards. */
function meter() {
  const hash = createHash("sha256");
  let size = 0;
  let done: string | undefined;
  return {
    stream: new Transform({
      transform(part: Buffer, _, next) {
        hash.update(part);
        size += part.length;
        next(null, part);
      },
    }),
    size: () => size,
    sha256: () => {
      done ??= hash.digest("hex");
      return done;
    },
  };
}

/** Wait for all of them. After a failure the others stop at their next step, and are waited for too. */
async function allOrStop(jobs: Promise<void>[], stop: () => void): Promise<void> {
  const results = await Promise.allSettled(
    jobs.map((j) =>
      j.catch((err: unknown) => {
        stop();
        throw err;
      }),
    ),
  );
  for (const r of results) if (r.status === "rejected") throw r.reason;
}

async function isSame(path: string, file: OffsiteFile): Promise<boolean> {
  if (!existsSync(path) || statSync(path).size !== file.size) return false;
  const hash = createHash("sha256");
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest("hex") === file.sha256;
}

/** Every file under a folder, as paths with `/` whatever the system. */
function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .sort();
}
