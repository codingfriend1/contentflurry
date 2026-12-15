import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  isCustomRolePermission,
  openDatabase,
  type Principal,
  type Role,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
let broker: Broker;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-roles-"));
  broker = new Broker({ db: openDatabase(join(dir, "site.db")), mediaDir: join(dir, "media") });
  broker.principal(owner);
});

function person(role: string, name = "Sam") {
  const token = broker.createInvite(owner, { name, role: role as never });
  return broker.acceptInvite(token, { name }).principal;
}

describe("custom roles", () => {
  it("lets someone publish their own pages but only draft posts", () => {
    const role = broker.saveRole(owner, {
      name: "Page writer",
      permissions: [
        "content:readDrafts:page.own",
        "content:write:page.own",
        "content:publish:page.own",
        "content:write:post.own",
      ],
    });
    const sam = person(role);
    const page = broker.createDraft(sam, "page", { title: "About", slug: "about" });
    broker.publish(sam, page.id);
    const post = broker.createDraft(sam, "post", { title: "News", slug: "news" });
    expect(() => broker.publish(sam, post.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    // Someone else's page stays out of reach.
    const theirs = broker.createDraft(owner, "page", { title: "Theirs", slug: "theirs" });
    expect(() =>
      broker.updateDraft(
        sam,
        theirs.id,
        { title: "Mine now" },
        { baseVersionId: theirs.versionId },
      ),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
  });

  const sharedRole = (name: string, verbs: string[]) =>
    broker.saveRole(owner, { name, permissions: verbs.map((v) => `content:${v}:post.shared`) });
  const titles = (p: Principal) =>
    broker
      .browse(p, "post", { sort: "title" })
      .docs.map((d) => d.data.title)
      .join();
  const denied = expect.objectContaining({ code: "CF-AUTH001" });

  it("opens an item to the people it's shared with, as far as their role allows", () => {
    const sam = person(sharedRole("Helper", ["readDrafts", "write"]));
    const mine = broker.createDraft(owner, "post", { title: "Owner's", slug: "owners" });
    broker.createDraft(owner, "post", { title: "Private", slug: "private" });
    broker.createDraft(sam, "post", { title: "Sam's", slug: "sams" });
    expect(titles(sam)).toBe("Sam's");
    expect(() => broker.get(sam, mine.id, { draft: true })).toThrow(denied);

    expect(broker.sharing(owner, { id: mine.id })).toEqual([
      { id: sam.id, name: "Sam", shared: false, can: ["readDrafts", "write"] },
    ]);
    broker.share(owner, mine.id, [sam.id]);
    expect(titles(sam)).toBe("Owner's,Sam's");
    expect(broker.authors(sam, "post").map((a) => a.name)).toEqual(["Owner", "Sam"]);
    const edited = broker.updateDraft(
      sam,
      mine.id,
      { title: "Owner's, edited" },
      { baseVersionId: mine.versionId },
    );
    expect(broker.history(sam, mine.id)).toHaveLength(2);
    // Their role says nothing about publishing or deleting, and a share can't be passed on.
    expect(() => broker.publish(sam, mine.id)).toThrow(denied);
    expect(() => broker.trash(sam, mine.id)).toThrow(denied);
    expect(() => broker.share(sam, mine.id, [])).toThrow(denied);

    expect(broker.sharing(sam, { id: mine.id })).toBeNull();
    expect(broker.sharing(owner, { type: "page" })).toEqual([]);
    expect(broker.sharing(owner, { type: "site" })).toBeNull();
    broker.share(owner, mine.id, []);
    expect(titles(sam)).toBe("Sam's");
    expect(() =>
      broker.updateDraft(sam, mine.id, { title: "No" }, { baseVersionId: edited.versionId }),
    ).toThrow(denied);
    const log = broker.auditLog(owner).filter((e) => e.action === "content.share");
    expect(log.map((e) => e.summary)).toEqual([
      "Stopped sharing this post",
      "Shared this post with 1 person",
    ]);
  });

  it("offers only people whose role opens shared items, and ignores anyone else", () => {
    const own = broker.saveRole(owner, {
      name: "Own posts only",
      permissions: ["content:readDrafts:post.own", "content:write:post.own"],
    });
    const ed = person(own, "Ann");
    const post = broker.createDraft(owner, "post", { title: "A", slug: "a" });
    expect(broker.sharing(owner, { id: post.id })).toEqual([]);
    broker.share(owner, post.id, [ed.id]);
    expect(() => broker.get(ed, post.id, { draft: true })).toThrow(denied);
    const claude: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };
    expect(() => broker.share(claude, post.id, [])).toThrow(denied);
  });

  it("opens shared items to authors and contributors, but not for deleting", () => {
    const ann = person("author", "Ann");
    const con = person("contributor", "Con");
    const doc = broker.createDraft(owner, "post", { title: "Joint", slug: "joint" });
    const edit = (p: Principal, title: string) =>
      broker.updateDraft(
        p,
        doc.id,
        { title },
        { baseVersionId: broker.get(owner, doc.id, { draft: true }).versionId },
      );
    for (const p of [ann, con]) {
      expect(() => broker.get(p, doc.id, { draft: true })).toThrow();
      expect(() => edit(p, "No")).toThrow();
    }
    const options = broker.sharing(owner, { id: doc.id }) ?? [];
    expect(options.find((o) => o.id === ann.id)?.can).toEqual(["readDrafts", "write", "publish"]);
    expect(options.find((o) => o.id === con.id)?.can).toEqual(["readDrafts", "write"]);

    broker.share(owner, doc.id, [ann.id, con.id]);
    expect(edit(con, "From Con").data.title).toBe("From Con");
    expect(() => broker.publish(con, doc.id)).toThrow();
    expect(edit(ann, "From Ann").data.title).toBe("From Ann");
    broker.publish(ann, doc.id);
    for (const p of [ann, con]) {
      expect(() => broker.trash(p, doc.id)).toThrow();
      // It can't be passed on.
      expect(broker.sharing(p, { id: doc.id })).toBeNull();
    }
    broker.share(owner, doc.id, []);
    for (const p of [ann, con]) expect(() => edit(p, "Again")).toThrow();
  });

  it("gives an author their own list, live things to pick from, and no one else's drafts", () => {
    const ann = person("author", "Ann");
    broker.createDraft(owner, "post", { title: "Secret", slug: "secret" });
    broker.createDraft(ann, "post", { title: "Ann's", slug: "anns" });
    expect(titles(ann)).toBe("Ann's");
    expect(broker.query(ann, "post", { drafts: true })).toHaveLength(1);
    const live = broker.createDraft(owner, "category", { name: "Live", slug: "live" });
    broker.publish(owner, live.id);
    broker.updateDraft(
      owner,
      live.id,
      { name: "Not yet announced" },
      { baseVersionId: broker.get(owner, live.id).versionId },
    );
    broker.createDraft(owner, "category", { name: "Hidden", slug: "hidden" });
    expect(broker.choices(ann, "category")).toEqual([{ id: live.id, name: "Live" }]);
    // The site's settings aren't anyone's own.
    expect(() => broker.query(ann, "site", { drafts: true })).toThrow(denied);
    const viewer = person(broker.saveRole(owner, { name: "Reader", permissions: [] }), "Ray");
    expect(() => broker.browse(viewer, "post")).toThrow(denied);
  });

  it("ends a share when the person is removed, and a restore doesn't bring one back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-share-"));
    broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
    });
    broker.principal(owner);
    const sam = person(sharedRole("Helper", ["readDrafts"]));
    const post = broker.createDraft(owner, "post", { title: "A", slug: "a" });
    broker.share(owner, post.id, [sam.id]);
    expect(broker.exportPerson(owner, sam.id).sharedWithThem).toMatchObject([
      { documentId: post.id },
    ]);
    const backup = broker.backup(owner);
    broker.share(owner, post.id, []);
    await broker.restore(owner, backup.name);
    expect(() => broker.get(sam, post.id, { draft: true })).toThrow(denied);
    broker.share(owner, post.id, [sam.id]);
    broker.removePerson(owner, sam.id);
    expect(broker.sharing(owner, { id: post.id })).toEqual([]);
  });

  it("never holds people, plugins, settings, backups or the activity log", () => {
    for (const perm of [
      "*",
      "principals:manage",
      "roles:manage",
      "plugin:approve",
      "site:restore",
      "audit:read",
      "content:write:secret-plugin-type",
    ])
      expect(() => broker.saveRole(owner, { name: "Sneaky", permissions: [perm] })).toThrow(
        expect.objectContaining({ code: "CF-AUTH004" }),
      );
    expect(isCustomRolePermission("content:delete:post.own", ["post"])).toBe(true);
    expect(isCustomRolePermission("content:delete:*", ["post"])).toBe(false);
  });

  it("changes apply at once, and a role in use can't be deleted", () => {
    const role = broker.saveRole(owner, { name: "Helper", permissions: [] });
    const sam = person(role);
    expect(() =>
      broker.createDraft(broker.principal(sam), "post", { title: "A", slug: "a" }),
    ).toThrow();
    broker.saveRole(owner, { id: role, name: "Helper", permissions: ["content:write:post.own"] });
    expect(
      broker.createDraft(broker.principal(sam), "post", { title: "A", slug: "a" }).id,
    ).toBeTruthy();

    expect(() => broker.deleteRole(owner, role)).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
    broker.setAccess(owner, sam.id, { roles: ["author"] });
    broker.deleteRole(owner, role);
    expect(broker.customRoles(owner)).toEqual([]);
  });

  it("only the owner and admins manage roles, and names can't copy a built-in role", () => {
    const editor = person("editor", "Ed");
    expect(() => broker.saveRole(editor, { name: "Mine", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    expect(() => broker.saveRole(owner, { name: "Editor", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
  });
});

describe("who can work with a kind of content", () => {
  const book = {
    kind: "collection" as const,
    title: "title",
    fields: { title: { kind: "text" as const, required: true }, slug: { kind: "slug" as const } },
  };
  const isNew = expect.objectContaining({ code: "CF-AUTH006" });
  const denied = expect.objectContaining({ code: "CF-AUTH001" });
  const claude: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };

  /** The same site, started again with one more content type. */
  function addBooks() {
    const dir = mkdtempSync(join(tmpdir(), "cf-types-"));
    const options = { mediaDir: join(dir, "media"), backupDir: join(dir, "backups") };
    const db = openDatabase(join(dir, "site.db"));
    broker = new Broker({ db, ...options });
    broker.principal(owner);
    broker = new Broker({ db, ...options, types: { book } });
  }

  it("leaves the types a site starts with as they were, and keeps a new one closed", () => {
    expect(broker.typeAccess(owner).every((t) => t.choice === "usual")).toBe(true);
    addBooks();
    expect(
      broker
        .typeAccess(owner)
        .filter((t) => t.choice === "new")
        .map((t) => t.type),
    ).toEqual(["book"]);
    const mine = broker.createDraft(owner, "book", { title: "Mine" });
    for (const p of [person("editor", "Ed"), person("author", "Al"), claude]) {
      expect(() => broker.createDraft(p, "book", { title: "Theirs" })).toThrow(isNew);
      expect(() => broker.get(p, mine.id, { draft: true })).toThrow(isNew);
      expect(() => broker.browse(p, "book")).toThrow(isNew);
      expect(broker.choices(p, "book")).toEqual([]);
    }
    // Other kinds of content carry on, and what's live can still be read.
    expect(broker.createDraft(claude, "post", { title: "Post", slug: "post" }).id).toBeTruthy();
    broker.publish(owner, mine.id);
    expect(broker.get(person("viewer", "Vi"), mine.id).data.title).toBe("Mine");
  });

  it("opens to the usual roles, or only to roles that name it", () => {
    addBooks();
    const ed = person("editor", "Ed");
    broker.setTypeAccess(owner, "book", "usual");
    const theirs = broker.createDraft(ed, "book", { title: "Theirs" });
    expect(broker.createDraft(claude, "book", { title: "Claude's" }).id).toBeTruthy();

    broker.setTypeAccess(owner, "book", "chosen", false);
    expect(() => broker.get(ed, theirs.id, { draft: true })).toThrow(denied);
    expect(() => broker.createDraft(claude, "book", { title: "More" })).toThrow(denied);
    const role = broker.saveRole(owner, {
      name: "Librarian",
      permissions: ["content:write:book", "content:readDrafts:book"],
    });
    const lib = person(role, "Lib");
    expect(broker.get(lib, theirs.id, { draft: true }).data.title).toBe("Theirs");
    expect(() => broker.publish(lib, theirs.id)).toThrow(denied);

    broker.setTypeAccess(owner, "book", "chosen", true);
    expect(broker.createDraft(claude, "book", { title: "More" }).id).toBeTruthy();
    expect(() => broker.createDraft(ed, "book", { title: "No" })).toThrow(denied);
    expect(
      broker
        .checkAccess(owner, { role: "editor" }, theirs.id)
        .can.filter((c) => c.allowed)
        .map((c) => c.verb),
    ).toEqual(["read"]);
  });

  it("is the owner's and admins' choice, and a restore doesn't undo it", async () => {
    addBooks();
    for (const p of [person("editor", "Ed"), claude])
      expect(() => broker.setTypeAccess(p, "book", "usual")).toThrow(denied);
    broker.setTypeAccess(owner, "book", "usual");
    const backup = await broker.backup(owner);
    broker.setTypeAccess(owner, "book", "chosen", false);
    await broker.restore(owner, backup.name);
    expect(broker.typeAccess(owner).find((t) => t.type === "book")).toMatchObject({
      choice: "chosen",
      agents: false,
    });
  });

  it("doesn't name an item someone can't open when showing where an image is used", () => {
    addBooks();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const image = broker.addMedia(owner, { filename: "dot.png", bytes: png });
    broker.createDraft(owner, "book", { title: `Secret ${image.id}` });
    const used = broker.mediaUsage(person("editor", "Ed"), image.id);
    expect(used).toHaveLength(1);
    expect(used[0]?.title).toBe("A book you can't open");
  });
});

describe("checking access", () => {
  const answers = (who: { id: string } | { role: Role }, item: string) =>
    Object.fromEntries(
      broker
        .checkAccess(owner, who, item)
        .can.map((c) => [c.verb, `${c.allowed ? "yes" : "no"} ${c.reach}`]),
    );

  it("says what each person can do with an item, and how far their role reaches", () => {
    const sam = person("author");
    const theirs = broker.createDraft(owner, "post", { title: "Theirs", slug: "theirs" });
    const mine = broker.createDraft(sam, "post", { title: "Mine", slug: "mine" });
    expect(answers({ id: sam.id }, theirs.id)).toMatchObject({
      read: "yes all",
      readDrafts: "no shared",
      write: "no shared",
      delete: "no own",
      share: "no shared",
    });
    expect(answers({ id: sam.id }, mine.id)).toMatchObject({
      publish: "yes shared",
      delete: "yes own",
      share: "yes shared",
    });
    broker.share(owner, theirs.id, [sam.id]);
    expect(broker.checkAccess(owner, { id: sam.id }, theirs.id)).toMatchObject({
      mine: false,
      shared: true,
    });
    expect(answers({ id: sam.id }, theirs.id)).toMatchObject({
      write: "yes shared",
      delete: "no own",
      share: "no shared",
    });
  });

  it("gives the same answer as really trying it", () => {
    const custom = broker.saveRole(owner, {
      name: "Helper",
      permissions: ["content:write:post", "content:readDrafts:post", "content:publish:post.own"],
    });
    let n = 0;
    for (const role of ["admin", "editor", "author", "contributor", "viewer", custom]) {
      const sam = person(role, `Sam ${role}`);
      for (const maker of [owner, broker.principal(sam)])
        for (const shared of [false, true]) {
          if (maker !== owner && (role === "viewer" || shared)) continue;
          const doc = broker.createDraft(maker, "post", {
            title: "Try",
            slug: `try-${++n}`,
          });
          // Viewers can't be shared with, so the choice is left out.
          if (shared) broker.share(owner, doc.id, [sam.id]);
          const said = Object.fromEntries(
            broker.checkAccess(owner, { id: sam.id }, doc.id).can.map((c) => [c.verb, c.allowed]),
          );
          const works = (act: () => unknown) => {
            try {
              act();
              return true;
            } catch (err) {
              expect(err).toMatchObject({ code: "CF-AUTH001" });
              return false;
            }
          };
          const them = broker.principal(sam);
          expect(works(() => broker.get(them, doc.id, { draft: true }))).toBe(said.readDrafts);
          expect(broker.sharing(them, { id: doc.id }) !== null).toBe(said.share);
          expect(
            works(() =>
              broker.updateDraft(
                them,
                doc.id,
                { title: "Tried" },
                { baseVersionId: doc.versionId },
              ),
            ),
          ).toBe(said.write);
          expect(works(() => broker.publish(them, doc.id))).toBe(said.publish);
          expect(works(() => broker.trash(them, doc.id))).toBe(said.delete);
        }
    }
  });

  it("checks a role as someone who didn't make the item, and changes nothing", () => {
    const doc = broker.createDraft(owner, "post", { title: "Theirs", slug: "theirs" });
    const before = broker.activity(owner, { limit: 100 }).total;
    expect(answers({ role: "editor" }, doc.id).write).toBe("yes all");
    expect(answers({ role: "author" }, doc.id).write).toBe("no shared");
    expect(answers({ role: "viewer" }, doc.id).write).toBe("no none");
    expect(broker.activity(owner, { limit: 100 }).total).toBe(before);
    expect(() => broker.checkAccess(owner, { role: "custom:gone" }, doc.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC001" }),
    );
  });

  it("is only for people who manage people", () => {
    const doc = broker.createDraft(owner, "post", { title: "Theirs", slug: "theirs" });
    const denied = expect.objectContaining({ code: "CF-AUTH001" });
    for (const role of ["editor", "viewer"]) {
      const sam = person(role, role);
      expect(() => broker.accessSubjects(sam)).toThrow(denied);
      expect(() => broker.checkAccess(sam, { role: "editor" }, doc.id)).toThrow(denied);
    }
    const claude = broker.principal({ id: "agent:claude", kind: "agent", name: "Claude" });
    expect(() => broker.checkAccess(claude, { role: "editor" }, doc.id)).toThrow(denied);
    expect(answers({ id: claude.id }, doc.id)).toMatchObject({
      write: "yes all",
      publish: "no none",
      delete: "no none",
      share: "no all",
    });
  });
});
