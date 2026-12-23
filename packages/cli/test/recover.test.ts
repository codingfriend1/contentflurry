import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Broker, createLogger, openDatabase, type Principal, readEnv } from "@contentflurry/core";
import { createSite } from "@contentflurry/server";
import { describe, expect, it } from "vitest";
import { fakeStorage } from "../../server/test/fake-storage.ts";
import { runRecover } from "../src/recover.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const log = createLogger({ sink: () => {} });

describe("contentflurry recover", () => {
  it("puts a whole site back on a new server, people included, with nobody signed in", async () => {
    const storage = await fakeStorage();
    const old = mkdtempSync(join(tmpdir(), "cf-old-"));
    const site = await createSite(fixture, readEnv({ CONTENTFLURRY_DATA_DIR: old }), log, {
      backups: { storage: storage.options },
    });
    const { broker } = site;
    broker.principal(owner);
    const doc = broker.createDraft(owner, "posts", { title: "Saved", slug: "saved" });
    const image = broker.images.create(owner, {
      filename: "a.png",
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]),
    });
    const invite = broker.invites.create(owner, { name: "Sam", roles: ["editor"] });
    const { session } = broker.invites.accept(invite);
    expect(broker.sessions.who(session)).not.toBeNull();
    broker.offsite.save(
      owner,
      site.secret,
      { endpoint: "https://s3.storage.example", bucket: "bbb", accessKey: "K", secretKey: "S" },
      "old.example",
    );
    const key = await broker.offsite.newKey(owner);
    await broker.offsite.confirmKey(owner, key, "old.example");
    const backup = broker.backups.create(owner);
    const { startOffsite } = await import("../../server/src/background/offsite.ts");
    await startOffsite({ broker, secret: site.secret, log, s3: storage.options }).send();
    expect(broker.offsite.get(owner)?.sentName).toBe(backup.name);

    const fresh = mkdtempSync(join(tmpdir(), "cf-fresh-"));
    const env = { CONTENTFLURRY_DATA_DIR: fresh };
    const lines: string[] = [];
    const recover = (recoveryKey: string) => {
      const answers = ["https://s3.storage.example", "bbb", "", "K", "S", "", recoveryKey];
      return runRecover(
        ".",
        env,
        async () => answers.shift() ?? "",
        (l) => lines.push(l),
        storage.options,
      );
    };
    await expect(recover("AGE-SECRET-KEY-1NOPE")).rejects.toMatchObject({ code: "CF-BAK002" });
    // A site folder that was started once, as the installer does, has an empty database.
    openDatabase(join(fresh, "site.db")).close();
    expect(await recover(key)).toBe(0);
    expect(lines.join("\n")).toContain("old-example-");

    const back = new Broker({
      db: openDatabase(join(fresh, "site.db")),
      mediaDir: join(fresh, "media"),
    });
    expect(back.get(owner, doc.id, { drafts: true }).data.title).toBe("Saved");
    expect(back.staff.find(owner).map((p) => p.name)).toContain("Sam");
    expect(back.sessions.who(session)).toBeNull();
    expect(back.offsite.get(owner)).toBeNull();
    expect(readFileSync(join(fresh, "media", image.id, "a.png"))[8]).toBe(7);

    // Never over a site that has something in it.
    await expect(recover(key)).rejects.toMatchObject({ code: "CF-BAK004" });
    site.close();
    storage.close();
  });
});
