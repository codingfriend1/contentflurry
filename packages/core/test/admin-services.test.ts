import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adminContentFor, adminPeopleFor, teamsFor } from "@contentflurry/schema/admin";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  ContentService,
  openDatabase,
  PeopleService,
  type Principal,
  TeamService,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const plugin: Principal = {
  id: "plugin:shop",
  kind: "plugin",
  name: "shop",
  roles: [],
  people: ["read:members", "ban:members", "remove:members"],
};
const code = (c: string) => expect.objectContaining({ code: c });

let broker: Broker;
let clock: Date;
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-admin-services-"));
  clock = new Date("2026-01-01T00:00:00Z");
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    backupDir: join(dir, "backups"),
    clock: () => clock,
  });
  broker.principal(owner);
});
const person = (name: string, roles = ["reviewer"]) =>
  broker.invites.accept(broker.invites.create(owner, { name, roles })).principal;
const teams = (p: Principal) => {
  const service = new TeamService(broker, p);
  return teamsFor((verb, ask) => service.call(verb, ask));
};
const people = (p: Principal) => {
  const service = new PeopleService(broker, p);
  return adminPeopleFor((kind, verb, ask) => service.call(kind, verb, ask));
};

describe("content", () => {
  const content = (p: Principal, admin = true) => {
    const service = new ContentService(broker, p, admin ? { admin } : { says: "the shop plugin" });
    return adminContentFor((type, verb, ask) => service.call(type, verb, ask));
  };

  it("goes on and off the site, with a history in the admin's words", async () => {
    const { posts } = content(owner);
    const post = await posts.create(
      { title: "Soup", slug: "soup" },
      { message: "Created in the admin" },
    );
    expect((await posts.publish(post.id, { heed: true })).status).toBe("published");
    const live = await posts.get(post.id, { drafts: true });
    await posts.update(
      post.id,
      { title: "Stew" },
      { message: "Edited in the list", version: live?.version },
    );
    expect(await posts.versions(post.id)).toMatchObject([
      { message: "Edited in the list", current: true, published: false },
      { message: "Created in the admin", current: false, published: true },
    ]);
    expect((await posts.unpublish(post.id)).status).toBe("archived");
    expect(await posts.get(post.id)).toBeNull();
  });

  it("has lists that search and sort by what only the admin sees", async () => {
    const { posts } = content(owner);
    const soup = await posts.create({ title: "Soup", slug: "soup" });
    const stew = await posts.create({ title: "Stew", slug: "stew" });
    await posts.publish(stew.id);
    const titles = async (options: Parameters<typeof posts.find>[0]) =>
      (await posts.find({ drafts: true, ...options })).map((d) => d.title);
    expect(await titles({ search: "sou" })).toEqual(["Soup"]);
    expect(await titles({ state: "live" })).toEqual(["Stew"]);
    expect(await titles({ author: owner.id, sort: { title: -1 } })).toEqual(["Stew", "Soup"]);
    expect(await posts.get(soup.id, { drafts: true })).toMatchObject({
      saved: { createdBy: owner.id, live: false, scheduled: false },
    });

    const others = content(owner, false).posts;
    for (const only of [{ search: "sou" }, { author: owner.id }, { state: "draft" as const }])
      await expect(others.find({ drafts: true, ...only })).rejects.toThrow(
        /only work in the admin/,
      );
    expect(await others.get(stew.id)).not.toHaveProperty("saved");
  });

  it("isn't written over when someone saved after the form was opened", async () => {
    const { posts } = content(owner);
    const { id } = await posts.create({ title: "Soup", slug: "soup" });
    const version = (await posts.versions(id))[0]?.id ?? "";
    await posts.update(id, { title: "Mine" }, { version });
    await expect(posts.update(id, { title: "Theirs" }, { version })).rejects.toEqual(
      code("CF-DOC003"),
    );
    expect((await posts.get(id, { drafts: true }))?.title).toBe("Mine");
  });

  it("asks what the person who's signed in may do", async () => {
    const { id } = await content(owner).posts.create({ title: "Soup", slug: "soup" });
    await content(owner).posts.publish(id);
    const { posts } = content(person("Rae"));
    await expect(posts.update(id, { title: "x" })).rejects.toEqual(code("CF-AUTH001"));
    await expect(posts.unpublish(id)).rejects.toEqual(code("CF-AUTH001"));
    await expect(posts.remove(id)).rejects.toEqual(code("CF-AUTH001"));
  });

  it("has nothing more for a plugin, even one that may change everything", async () => {
    // As the owner, so it's the service that says no and not a permission that's missing.
    const { posts } = content(owner, false);
    const { id } = await posts.create(
      { title: "Soup", slug: "soup" },
      { message: "Nothing to see here" },
    );
    const version = broker.history.find(owner, id)[0]?.id ?? "";
    const stew = await posts.update(id, { title: "Stew" }, { message: "By the owner", version });
    // What someone saved since the version it read is never overwritten.
    await expect(posts.update(id, { title: "Broth" }, { version })).rejects.toEqual(
      code("CF-DOC003"),
    );
    await posts.update(id, { title: "Broth" }, { version: stew.version });
    await posts.publish(id);
    await expect(posts.unpublish(id)).rejects.toThrow(/only the admin/);
    // Its history is open to it, with the words it can't choose.
    expect((await posts.versions(id)).map((v) => v.message)).toEqual([
      "Changed by the shop plugin",
      "Changed by the shop plugin",
      "Created by the shop plugin",
    ]);
  });
});

describe("teams", () => {
  it("are made, changed and removed by name, and give their roles", async () => {
    const [ann, ben] = [person("Ann"), person("Ben")];
    const api = teams(owner);
    await api.create({ name: "editors", label: "Editors", roles: ["editor"] });
    await api.get("editors").members.add([{ id: ann.id }, { id: ben.id }]);
    await api.get("editors").members.remove([{ id: ben.id }]);
    expect(await api.get("editors").members.find()).toEqual([{ id: ann.id, name: "Ann" }]);
    expect(await api.get("editors").members.has(ben)).toBe(false);
    expect(await people(owner).staff.find({ query: { role: "editor" } })).toMatchObject([
      { name: "Ann" },
    ]);

    const changed = await api.update("editors", { label: "Copy desk" });
    expect(changed).toMatchObject({ name: "editors", label: "Copy desk", roles: ["editor"] });
    expect(await changed.members.find()).toHaveLength(1);
    await expect(api.create({ name: "editors", label: "Others" })).rejects.toThrow(
      /already called/,
    );
    await expect(api.create({ name: "Not this", label: "Others" })).rejects.toThrow(/lowercase/);

    await api.remove("editors");
    expect(await api.get("editors")).toBeNull();
    await expect(api.get("editors").members.add([ann])).rejects.toEqual(code("CF-DOC001"));
  });

  it("keep working when they were made before they had names", async () => {
    const id = broker.teams.create(owner, { name: "News", roles: [], members: [] }).id;
    const [found] = await teams(owner).find();
    expect(`team:${found?.name}`).toBe(id);
    expect(await teams(owner).get(found?.name ?? "")).toMatchObject({ label: "News" });
  });

  it("are only for who may manage people", async () => {
    await expect(teams(person("Ed", ["editor"])).find()).rejects.toEqual(code("CF-AUTH001"));
    await expect(teams(plugin).find()).rejects.toThrow(/not for plugins/);
  });
});

describe("helping a member sign in", () => {
  let id: string;
  let session: string;
  beforeEach(() => {
    broker.mail.save(owner, "secret", {
      host: "smtp.example.com",
      port: 465,
      password: "pw",
      fromAddress: "site@example.com",
      topics: ["access"],
    });
    broker.members.saveSettings(owner, { join: "anyone", helpAddress: "", waitDays: 3 });
    const { handle, mail } = broker.members.askToSignIn("sam@example.com", "203.0.113.7");
    const joined = broker.members.signInWithCode(handle, mail.data.code ?? "", "Safari", "x");
    id = joined.member.id;
    session = joined.session;
  });
  const letters = () => {
    const all = [];
    for (let m = broker.members.takeMail(); m; m = broker.members.takeMail()) {
      all.push(m);
      broker.members.recordMail(m.id, null);
    }
    return all;
  };

  it("emails them a link that signs them in, and keeps it nowhere", async () => {
    clock = new Date(clock.getTime() + 120_000);
    await people(owner).members.get(id).sendEmailCode();
    const [mail, ...more] = letters();
    expect(more).toEqual([]);
    expect(mail).toMatchObject({ to: "sam@example.com", kind: "signIn" });
    expect(Object.keys(mail?.data ?? {})).toEqual(["link"]);
    const link = mail?.data.link ?? "";
    expect(broker.members.signInWithLink(link, "Phone").member.id).toBe(id);
    expect(() => broker.members.signInWithLink(link, "Phone")).toThrow(code("CF-MEM002"));
    // As often as they could ask for one themselves.
    await expect(people(owner).members.get(id).sendEmailCode()).rejects.toEqual(code("CF-MEM003"));
  });

  it("keeps the wait, and what they turned off", async () => {
    const member = people(owner).members.get(id);
    broker.members.addPasskey(session, { id: "k1", publicKey: "pk", counter: 0, name: "Phone" });
    broker.members.setByEmail(session, false);
    letters();
    await expect(member.sendEmailCode()).rejects.toThrow(/turned off/);
    await expect(member.enableEmailCodes()).rejects.toEqual(code("CF-MEM005"));
    broker.members.startHelp(owner, id);
    await expect(member.enableEmailCodes()).rejects.toThrow(/isn't over/);
    clock = new Date(clock.getTime() + 3 * 86_400_000);
    await member.enableEmailCodes();
    const [key] = await member.passkeys();
    expect(key?.name).toBe("Phone");
    await key?.remove();
    expect(await member.passkeys()).toEqual([]);
  });

  it("isn't for plugins, whatever they may do with members", async () => {
    const member = people(plugin).members.get(id);
    for (const does of [
      "passkeys",
      "removePasskeys",
      "enableEmailCodes",
      "sendEmailCode",
      "signOut",
    ] as const)
      await expect(member[does]()).rejects.toThrow(`people.members can't ${does}`);
    await expect(people(plugin).members.create({ email: "a@example.com" })).rejects.toThrow();
  });
});
