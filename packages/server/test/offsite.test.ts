import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { ageDecrypt, createLogger, type Principal, readEnv } from "@contentflurry/core";
import { afterEach, describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";
import { signRequest } from "../src/s3.ts";
import { fakeStorage } from "./fake-storage.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

const png = (n: number) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 1, 2, 3]);

async function start(storage?: Awaited<ReturnType<typeof fakeStorage>>) {
  const store = storage ?? (await fakeStorage());
  if (!storage) closing.push(store.close);
  const dataDir = mkdtempSync(join(tmpdir(), "cf-offsite-site-"));
  const logs: string[] = [];
  const s = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: dataDir }),
    createLogger({ sink: (l) => logs.push(l) }),
    { backupStorage: store.options },
  );
  closing.push(() => s.close());
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const signin = await s.app.request(link.pathname + link.search);
  const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
  const get = async (path: string) =>
    (await s.app.request(`http://localhost${path}`, { headers: { cookie } })).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/backups"))?.[1] ?? "";
  const post = async (path: string, fields: Record<string, string> = {}) => {
    const res = await s.app.request(`http://localhost${path}`, {
      method: "POST",
      headers: { cookie },
      body: new URLSearchParams({ _csrf: csrf, ...fields }),
    });
    return { status: res.status, to: res.headers.get("location"), text: await res.text() };
  };
  const connect = () =>
    post("/admin/backups/storage/save", {
      endpoint: "https://s3.eu-west-1.storage.example",
      bucket: "my-backups",
      accessKey: "KEYID",
      secretKey: "very-secret-storage-key",
    });
  const newKey = async () =>
    /AGE-SECRET-KEY-1[A-Z0-9]+/.exec((await post("/admin/backups/key")).text)?.[0] ?? "";
  /** The page stops saying a backup is on its way when it has arrived or failed. */
  const settled = () =>
    expect.poll(() => get("/admin/backups"), { timeout: 5000 }).not.toContain("Sending a backup");
  const setUp = async () => {
    await connect();
    const key = await newKey();
    await post("/admin/backups/key/confirm", { key });
    await settled();
    return key;
  };
  return { ...s, store, dataDir, logs, get, post, connect, newKey, settled, setUp };
}

const names = (files: Map<string, Buffer>, part: string) =>
  [...files.keys()].filter((k) => k.includes(`/${part}/`));

describe("backups off the server", () => {
  it("signs requests the way Amazon's example does", async () => {
    // "GET Object", "PUT Object" and "GET Bucket (List Objects)" in Amazon's Signature Version 4 examples.
    const sign = async (request: Partial<Parameters<typeof signRequest>[1]>) =>
      (
        await signRequest(
          {
            region: "us-east-1",
            accessKey: "AKIAIOSFODNN7EXAMPLE",
            secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          },
          { method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/", ...request },
          new Date("2013-05-24T00:00:00Z"),
        )
      ).headers.authorization?.split("Signature=")[1];
    expect(await sign({ path: "/test.txt", headers: { range: "bytes=0-9" } })).toBe(
      "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    expect(
      await sign({
        method: "PUT",
        path: "/test%24file.text",
        headers: {
          date: "Fri, 24 May 2013 00:00:00 GMT",
          "x-amz-storage-class": "REDUCED_REDUNDANCY",
        },
        bodyHash: createHash("sha256").update("Welcome to Amazon S3.").digest("hex"),
      }),
    ).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
    expect(await sign({ query: { prefix: "J", "max-keys": "2" } })).toBe(
      "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });

  it("sends nothing until the recovery key is saved, then only locked files", async () => {
    const s = await start();
    const doc = s.broker.createDraft(ownerPrincipal, "posts", { title: "Plain words", slug: "p" });
    s.broker.publish(ownerPrincipal, doc.id);
    s.broker.images.create(ownerPrincipal, { filename: "a.png", bytes: png(1) });
    expect(await s.get("/admin/backups")).toContain("Keep a copy off this server");
    expect((await s.connect()).to).toBe("/admin/backups");
    expect(await s.get("/admin/backups")).toContain("One step is left");
    expect(await s.get("/admin")).toContain("Finish setting up backups");
    await s.post("/admin/backups/now");
    await s.settled();
    expect(s.store.files.size).toBe(0);

    const key = await s.newKey();
    const wrong = await s.post("/admin/backups/key/confirm", { key: `${key.slice(0, -1)}1` });
    expect(wrong.status).toBe(400);
    expect(wrong.text).toContain("That isn't the key you were shown");
    expect(wrong.text).not.toContain(key.slice(0, -1));
    expect((await s.post("/admin/backups/key/confirm", { key })).to).toBe("/admin/backups");
    await s.settled();
    expect(names(s.store.files, "backups")).toHaveLength(1);
    expect(names(s.store.files, "data")).toHaveLength(1);
    expect(names(s.store.files, "media").length).toBeGreaterThan(0);
    for (const file of s.store.files.values()) {
      expect(file.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
      expect(file.includes("Plain words")).toBe(false);
    }
    // Neither key that opens something is kept in readable form, logged or shown again.
    const kept = ["site.db", "site.db-wal"].map((f) => readFileSync(join(s.dataDir, f), "latin1"));
    for (const text of [...kept, ...s.logs, await s.get("/admin/backups/storage")]) {
      expect(text).not.toContain(key);
      expect(text).not.toContain("very-secret-storage-key");
    }
  });

  it("sends each image once, and clears out old daily backups and images nothing needs", async () => {
    const s = await start();
    mkdirSync(join(s.dataDir, "media", "x"), { recursive: true });
    writeFileSync(join(s.dataDir, "media", "x", "a.txt"), "hello");
    await s.setUp();
    const before = names(s.store.files, "media");
    s.broker.images.create(ownerPrincipal, { filename: "b.png", bytes: png(2) });
    // A second backup, in a later second.
    await s.post("/admin/backups/now");
    await s.settled();
    expect(names(s.store.files, "backups")).toHaveLength(2);
    expect(names(s.store.files, "media")).toHaveLength(before.length + 1);
    expect(names(s.store.files, "media")).toEqual(expect.arrayContaining(before));

    // Pretend both are long past, and the first image is in neither of the ones that stay.
    const folder = before[0]?.split("/media/")[0] ?? "";
    for (const k of [...names(s.store.files, "backups"), ...names(s.store.files, "data")])
      s.store.files.delete(k);
    for (let day = 10; day < 25; day++)
      for (const [part, end] of [
        ["backups", "json"],
        ["data", "db"],
      ])
        s.store.files.set(
          `${folder}/${part}/2031-01-${day}T00-00-00Z-daily.${end}.age`,
          Buffer.of(1),
        );
    rmSync(join(s.dataDir, "media", "x"), { recursive: true });
    await s.post("/admin/backups/now");
    await s.settled();
    const kept = names(s.store.files, "backups").filter((k) => k.includes("2031"));
    expect(kept).toHaveLength(9);
    expect(names(s.store.files, "data").filter((k) => k.includes("2031"))).toHaveLength(9);
    const after = names(s.store.files, "media");
    expect(after).toHaveLength(1);
    expect(before).not.toContain(after[0]);
  });

  it("brings a backup back with the key, and refuses another key or a swapped file", async () => {
    const s = await start();
    const doc = s.broker.createDraft(ownerPrincipal, "posts", { title: "First", slug: "first" });
    const image = s.broker.images.create(ownerPrincipal, { filename: "a.png", bytes: png(1) });
    const key = await s.setUp();

    // A new server: an empty site that knows only the storage account.
    const fresh = await start(s.store);
    await fresh.connect();
    const page = await fresh.get("/admin/backups/stored");
    const id = /<option value="([^"]+)"/.exec(page)?.[1] ?? "";
    expect(id).toMatch(/^localhost-[0-9a-f]{8}\/\d{4}-/);
    const restore = (with_: string, which = id) =>
      fresh.post("/admin/backups/stored/restore", { id: which, key: with_, confirm: "yes" });
    const other = await fresh.newKey();
    // A wrong key leaves you on the same page, with the same backup chosen and the box still ticked.
    const refused = await restore(other);
    expect(refused.status).toBe(400);
    expect(refused.text).toContain("That isn&#39;t the recovery key");
    expect(refused.text).toContain(`<option value="${id}" selected`);
    expect(refused.text).toMatch(/id="away-sure"[^>]*checked/);
    expect(refused.text).not.toContain(other);
    const unsure = await fresh.post("/admin/backups/stored/restore", { id, key });
    expect(unsure.status).toBe(400);
    expect(unsure.text).toContain("tick the box");
    expect((await restore("nonsense")).status).toBe(400);
    expect((await restore(key, "../../etc/passwd")).status).toBe(404);

    const [database, media] = ["data", "media"].map((p) => names(s.store.files, p)[0] ?? "");
    const right = s.store.files.get(database ?? "") as Buffer;
    s.store.files.set(database ?? "", s.store.files.get(media ?? "") as Buffer);
    expect((await restore(key)).text).toContain("damaged or was changed");
    expect(fresh.broker.find(ownerPrincipal, "posts", { drafts: true })).toHaveLength(0);
    s.store.files.set(database ?? "", right);

    const { to } = await restore(key);
    expect(to).toContain("/admin/backups/restored?");
    const done = await fresh.get(to ?? "");
    expect(done).toContain("Your site is restored");
    expect(done).toContain("Undo this restore");
    expect(fresh.broker.get(ownerPrincipal, doc.id, { drafts: true }).data.title).toBe("First");
    expect(readFileSync(join(fresh.dataDir, "media", image.id, "a.png"))[8]).toBe(1);
    // It still sends to the storage it was set up with, in its own folder.
    expect(fresh.broker.offsite.get(ownerPrincipal)?.bucket).toBe("my-backups");
  });

  it("says what's wrong when sending fails, and tries again", async () => {
    const s = await start();
    await s.setUp();
    expect(await s.get("/admin/backups")).not.toContain("didn't arrive");
    s.store.refuse((method) => (method === "PUT" ? [403, "AccessDenied"] : undefined));
    await s.post("/admin/backups/now");
    await s.settled();
    expect(await s.get("/admin/backups")).toContain("The last backup didn't arrive");
    expect(await s.get("/admin")).toContain("Backups aren't reaching your storage");
    // A key that can't delete is fine.
    s.store.refuse((method) => (method === "DELETE" ? [403, "AccessDenied"] : undefined));
    await s.post("/admin/backups/send");
    await s.settled();
    expect(await s.get("/admin/backups")).not.toContain("didn't arrive");
  });

  it("tries the storage before saving, and explains a refusal next to the right box", async () => {
    const s = await start();
    await s.setUp();
    const before = s.broker.offsite.get(ownerPrincipal);
    const typed = "a-new-typed-secret-key";
    const save = (more: Record<string, string> = {}) =>
      s.post("/admin/backups/storage/save", {
        provider: "other",
        endpoint: "https://s3.eu-west-1.storage.example",
        bucket: "another-bucket",
        accessKey: "OTHERID",
        secretKey: typed,
        ...more,
      });
    for (const [refusal, box, words] of [
      [[403, "InvalidAccessKeyId"], "accessKey", "doesn&#39;t know this Key ID"],
      [[403, "SignatureDoesNotMatch"], "secretKey", "doesn&#39;t belong to this Key ID"],
      [[404, "NoSuchBucket"], "bucket", "There&#39;s no bucket called “another-bucket”"],
      [[301, "PermanentRedirect"], "region", "isn&#39;t in this region"],
      [[403, "AccessDenied"], null, "isn&#39;t allowed to save files in “another-bucket”"],
      [[403, "RequestTimeTooSkewed"], null, "The clock on the server"],
    ] as const) {
      s.store.refuse(() => [refusal[0], refusal[1]]);
      const { status, text } = await save();
      expect(status).toBe(400);
      expect(text).toContain(words);
      expect(text).not.toContain(typed);
      expect([...text.matchAll(/id="away-(\w+)-problem"/g)].map((m) => m[1])).toEqual(
        box ? [box] : [],
      );
      // What worked before is still there.
      expect(text).toContain("Backups carry on with the settings you had");
      expect(s.broker.offsite.get(ownerPrincipal)).toEqual(before);
    }
    // A key that may save but not read is told apart.
    s.store.refuse((method) => (method === "GET" ? [403, "AccessDenied"] : undefined));
    const refused = (await save()).text;
    expect(refused).toContain("isn&#39;t allowed to read files back");

    // The secret key that was typed is still known, so only what was wrong is typed again.
    s.store.refuse(undefined);
    const _kept = /name="_kept" value="([^"]+)"/.exec(refused)?.[1] ?? "";
    const saved = await save({ secretKey: "", bucket: "right-bucket", _kept });
    expect(saved.to).toBe("/admin/backups");
    expect(s.broker.offsite.account(s.secret)).toMatchObject({
      bucket: "right-bucket",
      secretKey: typed,
    });
    await s.settled();
    // The test file isn't left behind.
    expect([...s.store.files.keys()].filter((k) => k.includes("check-"))).toEqual([]);
  });

  it("offers each provider its own steps, and marks every box that needs another look", async () => {
    const s = await start();
    const choice = await s.get("/admin/backups/storage");
    for (const [id, words] of [
      ["r2", "Create Account API token"],
      ["b2", "Add a New Application Key"],
      ["s3", "Block all public access"],
      ["other", "Address of the storage"],
    ]) {
      expect(choice).toContain(`?with=${id}`);
      const form = await s.get(`/admin/backups/storage?with=${id}`);
      expect(form).toContain(words);
      expect(form).toContain(`name="provider" value="${id}"`);
      // Every link goes to the company's own site, over https, and opens beside this page.
      for (const [, href, rest] of form.matchAll(/<a href="(https?:[^"]+)"([^>]*)>/g)) {
        expect(href).toMatch(
          /^https:\/\/(dash\.cloudflare|secure\.backblaze|console\.aws\.amazon)\.com\//,
        );
        expect(rest).toContain('target="_blank"');
      }
    }
    const [id, secret] = ["c".repeat(32), "d".repeat(64)];
    const save = (fields: Record<string, string>) =>
      s.post("/admin/backups/storage/save", { provider: "r2", ...fields });
    const empty = await save({});
    expect(empty.text).toMatch(/(<li><a href="#away-\w+">.*?<\/li>){4}/s);
    const swapped = await save({
      endpoint: `${"ab12".repeat(8)}.r2.cloudflarestorage.com/my-backups`,
      accessKey: secret,
      secretKey: id,
    });
    expect(swapped.status).toBe(400);
    expect(swapped.text).toContain("This looks like the Secret Access Key");
    // It may be a secret, so it isn't shown again. The bucket came from the address.
    expect(swapped.text).not.toContain(secret);
    expect(swapped.text).toContain('value="my-backups"');
    expect(s.broker.offsite.get(ownerPrincipal)).toBeNull();
  });

  it("is for people only, and uses a saved key only at the address it was typed for", async () => {
    const s = await start();
    await s.connect();
    const again = (endpoint: string) =>
      s.post("/admin/backups/storage/save", { endpoint, bucket: "my-backups", accessKey: "KEYID" });
    expect((await again("https://s3.eu-west-1.storage.example")).to).toBe("/admin/backups");
    expect((await again("https://collector.example")).text).toContain("Paste the Secret key too");
    const input = { endpoint: "https://collector.example", bucket: "bbb", accessKey: "KEYID" };
    expect(() => s.broker.offsite.save(ownerPrincipal, s.secret, input, "x")).toThrow(
      "type the secret key again",
    );
    for (const bad of ["http://s3.example.com", "https://127.0.0.1", "https://localhost"])
      expect((await again(bad)).status).toBe(400);
    const agent: Principal = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      permissions: [
        {
          can: ["see", "create", "write", "delete", "share"],
          tables: ["all"],
          fields: ["all", "published"],
          whose: "any",
          if: true,
        },
      ],
    };
    expect(() => s.broker.offsite.get(agent)).toThrow();
    expect(() => s.broker.offsite.toTry(agent, s.secret, input)).toThrow();
    await expect(s.broker.offsite.newKey(agent)).rejects.toThrow();
    expect(() => s.broker.backups.folder(agent)).toThrow();
    await expect(s.broker.offsite.newKey({ ...ownerPrincipal, confirmed: false })).rejects.toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
  });

  it("takes a recovery key from before, so one key opens the older and newer backups", async () => {
    const s = await start();
    const key = await s.setUp();
    const older = [...s.store.files.keys()];
    expect((await s.post("/admin/backups/away-off")).status).toBeLessThan(400);
    await s.connect();
    expect(await s.get("/admin/backups")).toContain("Use one I already have");
    // A slip is caught, nothing is sent, and what was typed isn't shown again.
    const slip = `${key.slice(0, -1)}${key.endsWith("Q") ? "P" : "Q"}`;
    const wrong = await s.post("/admin/backups/key/own", { key: slip });
    expect(wrong.status).toBe(400);
    expect(wrong.text).toContain("That key can't be used");
    expect(wrong.text).not.toContain(slip);
    expect(s.store.files.size).toBe(older.length);

    expect((await s.post("/admin/backups/key/own", { key })).to).toBe("/admin/backups");
    // Sending starts a moment after the answer, so "not sending" alone can be seen too early.
    const newerFiles = () => [...s.store.files.keys()].filter((k) => !older.includes(k));
    await expect.poll(() => newerFiles().length, { timeout: 5000 }).toBeGreaterThan(0);
    await s.settled();
    const newer = newerFiles();
    for (const path of [...older, ...newer]) {
      const file = s.store.files.get(path) as Buffer;
      const opened = ageDecrypt(
        (async function* () {
          yield file;
        })(),
        key,
      );
      let size = 0;
      for await (const part of opened) size += part.length;
      expect(size).toBeGreaterThan(0);
    }
    // The same key again changes nothing, so nothing is sent twice to another folder.
    const folders = () => new Set([...s.store.files.keys()].map((k) => k.split("/")[1])).size;
    const had = folders();
    await s.post("/admin/backups/key/own", { key });
    await s.settled();
    expect(folders()).toBe(had);
  });

  it("sends everything again to a new folder after a new recovery key", async () => {
    const s = await start();
    mkdirSync(join(s.dataDir, "media", "x"), { recursive: true });
    writeFileSync(join(s.dataDir, "media", "x", "a.txt"), "hello");
    await s.setUp();
    const folders = () => new Set([...s.store.files.keys()].map((k) => k.split("/")[1]));
    expect(folders().size).toBe(1);
    await s.post("/admin/backups/key/confirm", { key: await s.newKey() });
    await s.settled();
    expect(folders().size).toBe(2);
    expect(names(s.store.files, "media")).toHaveLength(2);
  });
});
