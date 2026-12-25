import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { f, type } from "@contentflurry/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, type Can, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let broker: Broker;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-roles-"));
  broker = new Broker({ db: openDatabase(join(dir, "site.db")), mediaDir: join(dir, "media") });
  broker.principal(owner);
});

/** Someone who publishes their own posts, as many sites have. */
const author = () =>
  broker.roles.create(owner, {
    name: "Author",
    permissions: [
      {
        can: ["create", "write"],
        tables: ["posts"],
        fields: ["all", "published"],
        whose: "shared",
        if: true,
      },
      { can: ["delete"], tables: ["posts"], whose: "own", if: true },
    ],
  }).id;
function person(role: string, name = "Sam") {
  const token = broker.invites.create(owner, { name, roles: [role] });
  return broker.invites.accept(token, { name }).principal;
}

describe("custom roles", () => {
  it("lets someone publish their own pages but only draft posts", () => {
    const role = broker.roles.create(owner, {
      name: "Page writer",
      permissions: [
        {
          can: ["create", "write"],
          tables: ["pages"],
          fields: ["all", "published"],
          whose: "own",
          if: true,
        },
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "own", if: true },
      ],
    }).id;
    const sam = person(role);
    const page = broker.createDraft(sam, "pages", { title: "About", slug: "about" });
    broker.publish(sam, page.id);
    const post = broker.createDraft(sam, "posts", { title: "News", slug: "news" });
    expect(() => broker.publish(sam, post.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    // Someone else's page stays out of reach.
    const theirs = broker.createDraft(owner, "pages", { title: "Theirs", slug: "theirs" });
    expect(() =>
      broker.updateDraft(
        sam,
        theirs.id,
        { title: "Mine now" },
        { baseVersionId: theirs.versionId },
      ),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
  });

  const sharedRole = (name: string, can: Can[], fields = ["all"]) =>
    broker.roles.create(owner, {
      name,
      permissions: [{ can, tables: ["posts"], fields, whose: "shared", if: true }],
    }).id;
  const titles = (p: Principal) =>
    broker
      .find(p, "posts", { drafts: true, sort: { title: 1 } })
      .map((d) => d.data.title)
      .join();
  const denied = expect.objectContaining({ code: "CF-AUTH001" });

  it("opens an item to the people it's shared with, as far as their role allows", () => {
    const sam = person(sharedRole("Helper", ["see", "create", "write"]));
    const mine = broker.createDraft(owner, "posts", { title: "Owner's", slug: "owners" });
    broker.createDraft(owner, "posts", { title: "Private", slug: "private" });
    broker.createDraft(sam, "posts", { title: "Sam's", slug: "sams" });
    expect(titles(sam)).toBe("Sam's");
    expect(() => broker.get(sam, mine.id, { drafts: true })).toThrow(denied);

    expect(broker.sharing.find(owner, { id: mine.id })).toEqual([
      { id: sam.id, name: "Sam", shared: false, can: ["see", "write"] },
    ]);
    broker.sharing.set(owner, mine.id, [sam.id]);
    expect(titles(sam)).toBe("Owner's,Sam's");
    expect(broker.authors(sam, "posts").map((a) => a.name)).toEqual(["Owner", "Sam"]);
    const edited = broker.updateDraft(
      sam,
      mine.id,
      { title: "Owner's, edited" },
      { baseVersionId: mine.versionId },
    );
    expect(broker.history.find(sam, mine.id)).toHaveLength(2);
    // Their role says nothing about publishing or deleting, and a share can't be passed on.
    expect(() => broker.publish(sam, mine.id)).toThrow(denied);
    expect(() => broker.trash.put(sam, mine.id)).toThrow(denied);
    expect(() => broker.sharing.set(sam, mine.id, [])).toThrow(denied);

    expect(broker.sharing.find(sam, { id: mine.id })).toBeNull();
    expect(broker.sharing.find(owner, "pages")).toEqual([]);
    expect(broker.sharing.find(owner, "branding")).toBeNull();
    broker.sharing.set(owner, mine.id, []);
    expect(titles(sam)).toBe("Sam's");
    expect(() =>
      broker.updateDraft(sam, mine.id, { title: "No" }, { baseVersionId: edited.versionId }),
    ).toThrow(denied);
    const log = broker.activity.find(owner).entries.filter((e) => e.action === "content.share");
    expect(log.map((e) => e.summary)).toEqual([
      "Stopped sharing this post",
      "Shared this post with 1 person",
    ]);
  });

  it("offers only people whose role opens shared items, and ignores anyone else", () => {
    const own = broker.roles.create(owner, {
      name: "Own posts only",
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "own", if: true },
      ],
    }).id;
    const ed = person(own, "Ann");
    const post = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    expect(broker.sharing.find(owner, { id: post.id })).toEqual([]);
    broker.sharing.set(owner, post.id, [ed.id]);
    expect(() => broker.get(ed, post.id, { drafts: true })).toThrow(denied);
    const claude: Principal = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    };
    expect(() => broker.sharing.set(claude, post.id, [])).toThrow(denied);
  });

  it("opens shared items as far as a role says, and never passes them on", () => {
    const ann = person(author(), "Ann");
    const con = person("writer", "Con");
    const doc = broker.createDraft(owner, "posts", { title: "Joint", slug: "joint" });
    const edit = (p: Principal, title: string) =>
      broker.updateDraft(
        p,
        doc.id,
        { title },
        { baseVersionId: broker.get(owner, doc.id, { drafts: true }).versionId },
      );
    for (const p of [ann, con]) {
      expect(() => broker.get(p, doc.id, { drafts: true })).toThrow();
      expect(() => edit(p, "No")).toThrow();
    }
    const options = broker.sharing.find(owner, { id: doc.id }) ?? [];
    expect(options.find((o) => o.id === ann.id)?.can).toEqual(["see", "write", "publish"]);
    expect(options.find((o) => o.id === con.id)?.can).toEqual(["see", "write"]);

    broker.sharing.set(owner, doc.id, [ann.id, con.id]);
    expect(edit(con, "From Con").data.title).toBe("From Con");
    expect(() => broker.publish(con, doc.id)).toThrow();
    expect(edit(ann, "From Ann").data.title).toBe("From Ann");
    broker.publish(ann, doc.id);
    for (const p of [ann, con]) {
      expect(() => broker.trash.put(p, doc.id)).toThrow();
      // It can't be passed on.
      expect(broker.sharing.find(p, { id: doc.id })).toBeNull();
    }
    broker.sharing.set(owner, doc.id, []);
    for (const p of [ann, con]) expect(() => edit(p, "Again")).toThrow();
  });

  it("gives someone their own list, live things to pick from, and no one else's drafts", () => {
    const ann = person(author(), "Ann");
    broker.createDraft(owner, "posts", { title: "Secret", slug: "secret" });
    broker.createDraft(ann, "posts", { title: "Ann's", slug: "anns" });
    expect(titles(ann)).toBe("Ann's");
    expect(broker.find(ann, "posts", { drafts: true })).toHaveLength(1);
    const live = broker.createDraft(owner, "categories", { name: "Live", slug: "live" });
    broker.publish(owner, live.id);
    broker.updateDraft(
      owner,
      live.id,
      { name: "Not yet announced" },
      { baseVersionId: broker.get(owner, live.id).versionId },
    );
    broker.createDraft(owner, "categories", { name: "Hidden", slug: "hidden" });
    expect(broker.choices(ann, "categories")).toEqual([{ id: live.id, name: "Live" }]);
    // The site's settings aren't anyone's own.
    expect(() => broker.find(ann, "branding", { drafts: true })).toThrow(denied);
    const viewer = person(
      broker.roles.create(owner, { name: "Reader", permissions: [] }).id,
      "Ray",
    );
    expect(() => broker.find(viewer, "posts", { drafts: true })).toThrow(denied);
  });

  it("ends a share when the person is removed, and a restore doesn't bring one back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-share-"));
    broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
    });
    broker.principal(owner);
    const sam = person(sharedRole("Helper", ["see"]));
    const post = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    broker.sharing.set(owner, post.id, [sam.id]);
    expect(broker.staff.export(owner, sam.id).sharedWithThem).toMatchObject([
      { documentId: post.id },
    ]);
    const backup = broker.backups.create(owner);
    broker.sharing.set(owner, post.id, []);
    await broker.backups.restore(owner, backup.name);
    expect(() => broker.get(sam, post.id, { drafts: true })).toThrow(denied);
    broker.sharing.set(owner, post.id, [sam.id]);
    broker.staff.remove(owner, sam.id);
    expect(broker.sharing.find(owner, { id: post.id })).toEqual([]);
  });

  it("never holds people, plugins, settings, backups or the activity log", () => {
    for (const on of ["all", "people", "settings", "branding", "backups", "activity", "secret"])
      expect(
        () =>
          broker.roles.create(owner, {
            name: "Sneaky",
            permissions: [{ can: ["see"], tables: [on], fields: ["all"], whose: "any", if: true }],
          }).id,
      ).toThrow(expect.objectContaining({ code: "CF-AUTH004" }));
    expect(() => broker.roles.update(owner, "manager", { name: "Boss", permissions: [] })).toThrow(
      /always opens everything/,
    );
  });

  it("is checked by the roles collection, whichever way it's saved", () => {
    const roles = broker.asPerson(owner).content.roles;
    const sneaky = {
      can: ["see"],
      tables: ["people"],
      fields: ["all"],
      whose: "any",
      if: true,
    } as const;
    const at = new Date().toISOString();
    expect(() =>
      roles.create({
        id: "sneaky",
        name: "Sneaky",
        permissions: [sneaky],
        createdAt: at,
        updatedAt: at,
      }),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH004" }));
    const id = author();
    expect(() => roles.update({ id }, { permissions: [sneaky] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
    expect(() => roles.update({ id: "visitors" }, { permissions: [sneaky] })).toThrow(
      /only see what's published/,
    );
  });

  it("opens only what whoever saves or gives it holds", () => {
    // Only the Owner and Manager change roles today, and they hold everything. The check stands anyway,
    // so a role that could ever change roles still can't hand out more than it has.
    const sam = broker.principal(person(author()));
    const own = { can: ["delete"], tables: ["posts"], whose: "own", if: true } as const;
    expect(broker.roles.more(sam, [own])).toBeNull();
    expect(broker.roles.more(sam, [{ ...own, whose: "any" }])).toMatch(/opens more than you have/);
    expect(broker.roles.more(owner, [{ ...own, whose: "any" }])).toBeNull();
  });

  it("changes apply at once, and a role in use can't be deleted", () => {
    const role = broker.roles.create(owner, { name: "Helper", permissions: [] }).id;
    const sam = person(role);
    expect(() =>
      broker.createDraft(broker.principal(sam), "posts", { title: "A", slug: "a" }),
    ).toThrow();
    broker.roles.update(owner, role, {
      name: "Helper",
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "own", if: true },
      ],
    });
    expect(
      broker.createDraft(broker.principal(sam), "posts", { title: "A", slug: "a" }).id,
    ).toBeTruthy();

    expect(() => broker.roles.remove(owner, role)).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
    broker.staff.update(owner, sam.id, { roles: ["writer"] });
    broker.roles.remove(owner, role);
    expect(broker.roles.find(owner).some((r) => r.id === role)).toBe(false);
  });

  it("can still be changed after content it's about is gone", () => {
    const db = openDatabase(":memory:");
    const recipe = type.collection({ titleField: "name", fields: { name: f.text() } });
    const types = { ...broker.types, recipe };
    const permission = { can: ["see"], tables: ["posts", "recipe"], fields: ["all"] } as const;
    const permissions = [{ ...permission, whose: "any", if: true } as const];
    const { id } = new Broker({ db, types }).roles.create(owner, { name: "Cook", permissions });
    const later = new Broker({ db });
    later.roles.update(owner, id, { name: "Chef", permissions });
    expect(later.roles.label(id)).toBe("Chef");
    expect(() => later.roles.create(owner, { name: "Other", permissions })).toThrow(
      /no table called/,
    );
  });

  it("only the owner and managers change roles, and names can't copy a built-in role", () => {
    const editor = person("editor", "Ed");
    expect(() => broker.roles.create(editor, { name: "Mine", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    expect(() => broker.roles.create(owner, { name: "Editor", permissions: [] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH004" }),
    );
  });
});

describe("a new kind of content", () => {
  const book = {
    drafts: true,
    titleField: "title",
    fields: { title: { kind: "text" as const, required: true }, slug: { kind: "slug" as const } },
  };
  const denied = expect.objectContaining({ code: "CF-AUTH001" });
  const claude: Principal = { id: "agent:claude", kind: "agent", name: "Claude" };
  const asClaude = () => broker.principal({ ...claude, for: { id: owner.id } });

  /** The same site, started again with one more content type. */
  function addBooks() {
    const dir = mkdtempSync(join(tmpdir(), "cf-types-"));
    const options = { mediaDir: join(dir, "media"), backupDir: join(dir, "backups") };
    const db = openDatabase(join(dir, "site.db"));
    broker = new Broker({ db, ...options });
    broker.principal(owner);
    broker = new Broker({ db, ...options, types: { book } });
  }

  it("is closed until a role opens it, while the rest carries on", () => {
    expect(broker.roles.unopened(owner)).toEqual([]);
    addBooks();
    expect(broker.roles.unopened(owner)).toEqual(["book"]);
    const mine = broker.createDraft(owner, "book", { title: "Mine" });
    for (const p of [person("editor", "Ed"), person("writer", "Al"), asClaude()]) {
      expect(() => broker.createDraft(p, "book", { title: "Theirs" })).toThrow();
      expect(() => broker.get(p, mine.id, { drafts: true })).toThrow();
      expect(() => broker.find(p, "book", { drafts: true })).toThrow();
      expect(broker.choices(p, "book")).toEqual([]);
    }
    expect(broker.createDraft(asClaude(), "posts", { title: "Post", slug: "p" }).id).toBeTruthy();
  });

  it("opens to the same people as another kind, in the same way", () => {
    addBooks();
    const people = [person("editor", "Ed"), person("writer", "Wren")];
    broker.roles.openLike(owner, "book", "posts");
    const [ed = owner, wren = owner] = people.map((p) => broker.principal(p));
    expect(broker.roles.unopened(owner)).toEqual([]);
    const theirs = broker.createDraft(ed, "book", { title: "Theirs" });
    broker.publish(ed, theirs.id);
    expect(broker.createDraft(asClaude(), "book", { title: "Claude's" }).id).toBeTruthy();
    // A writer works on their own posts, so it's their own books too.
    const mine = broker.createDraft(wren, "book", { title: "Mine" });
    expect(broker.find(wren, "book", { drafts: true }).map((d) => d.id)).toEqual([mine.id]);
    expect(() => broker.publish(wren, mine.id)).toThrow(denied);
    // Doing it twice changes nothing.
    const before = broker.roles.find(owner);
    broker.roles.openLike(owner, "book", "posts");
    expect(broker.roles.find(owner)).toEqual(before);
  });

  it("leaves out what a role opens only some items or fields of", () => {
    addBooks();
    const id = broker.roles.create(owner, {
      name: "Tagger",
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["tags"], whose: "any", if: true },
      ],
    }).id;
    broker.roles.openLike(owner, "book", "posts");
    expect(broker.roles.find(owner).find((r) => r.id === id)?.permissions).toEqual([
      { can: ["create", "write"], tables: ["posts"], fields: ["tags"], whose: "any", if: true },
    ]);
  });

  it("is the owner's and managers' to open, and never the site's own settings", () => {
    addBooks();
    for (const p of [person("editor", "Ed"), asClaude()])
      expect(() => broker.roles.openLike(p, "book", "posts")).toThrow();
    expect(() => broker.roles.openLike(owner, "branding", "posts")).toThrow(
      /only the Owner and Manager/,
    );
    broker.roles.openLike(person("manager", "Ma"), "book", "posts");
    expect(broker.roles.unopened(owner)).toEqual([]);
  });

  it("isn't named to someone who can't open it when showing where an image is used", () => {
    addBooks();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const image = broker.images.create(owner, { filename: "dot.png", bytes: png });
    broker.createDraft(owner, "book", { title: `Secret ${image.id}` });
    const used = broker.images.uses(person("editor", "Ed"), image.id);
    expect(used).toHaveLength(1);
    expect(used[0]?.title).toBe("A book you can't open");
  });
});

describe("checking access", () => {
  const answers = (who: { id: string } | { role: string }, item: string) =>
    Object.fromEntries(
      broker.access
        .check(owner, who, item)
        .can.map((c) => [
          c.verb,
          `${c.allowed ? "yes" : "no"} ${c.permissions.filter((s) => s.applies).length}/${c.permissions.length}`,
        ]),
    );

  it("says what each person can do with an item, and which lines say so", () => {
    const sam = person(author());
    const theirs = broker.createDraft(owner, "posts", { title: "Theirs", slug: "theirs" });
    const mine = broker.createDraft(sam, "posts", { title: "Mine", slug: "mine" });
    // Being able to write or delete an item comes with seeing it, so both lines are about seeing.
    expect(answers({ id: sam.id }, theirs.id)).toMatchObject({
      see: "no 0/2",
      write: "no 0/1",
      delete: "no 0/1",
      share: "no 0/0",
    });
    expect(answers({ id: sam.id }, mine.id)).toMatchObject({
      see: "yes 2/2",
      publish: "yes 1/1",
      delete: "yes 1/1",
      // Sharing is a permission of its own, also for what they made.
      share: "no 0/0",
    });
    broker.sharing.set(owner, theirs.id, [sam.id]);
    expect(broker.access.check(owner, { id: sam.id }, theirs.id)).toMatchObject({
      mine: false,
      shared: true,
    });
    expect(answers({ id: sam.id }, theirs.id)).toMatchObject({
      write: "yes 1/1",
      delete: "no 0/1",
      share: "no 0/0",
    });
  });

  it("gives the same answer as really trying it", () => {
    const custom = broker.roles.create(owner, {
      name: "Helper",
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "any", if: true },
        { can: ["write"], tables: ["posts"], fields: ["published"], whose: "own", if: true },
      ],
    }).id;
    let n = 0;
    for (const role of ["manager", "editor", author(), "writer", "reviewer", custom]) {
      const sam = person(role, `Sam ${role}`);
      for (const maker of [owner, broker.principal(sam)])
        for (const shared of [false, true]) {
          if (maker !== owner && (role === "reviewer" || shared)) continue;
          const doc = broker.createDraft(maker, "posts", {
            title: "Try",
            slug: `try-${++n}`,
          });
          // Viewers can't be shared with, so the choice is left out.
          if (shared) broker.sharing.set(owner, doc.id, [sam.id]);
          const said = Object.fromEntries(
            broker.access.check(owner, { id: sam.id }, doc.id).can.map((c) => [c.verb, c.allowed]),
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
          expect(works(() => broker.get(them, doc.id, { drafts: true }))).toBe(said.see);
          expect(broker.sharing.find(them, { id: doc.id }) !== null).toBe(said.share);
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
          expect(works(() => broker.trash.put(them, doc.id))).toBe(said.delete);
        }
    }
  });

  it("checks a role as someone who didn't make the item, and changes nothing", () => {
    const doc = broker.createDraft(owner, "posts", { title: "Theirs", slug: "theirs" });
    const before = broker.activity.find(owner, { limit: 100 }).total;
    expect(answers({ role: "editor" }, doc.id).write).toBe("yes 1/1");
    expect(answers({ role: "writer" }, doc.id).write).toBe("no 0/1");
    expect(answers({ role: "reviewer" }, doc.id).write).toBe("no 0/0");
    expect(broker.activity.find(owner, { limit: 100 }).total).toBe(before);
    expect(() => broker.access.check(owner, { role: "role:gone" }, doc.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC001" }),
    );
  });

  it("is only for people who manage people", () => {
    const doc = broker.createDraft(owner, "posts", { title: "Theirs", slug: "theirs" });
    const denied = expect.objectContaining({ code: "CF-AUTH001" });
    for (const role of ["editor", "reviewer"]) {
      const sam = person(role, role);
      expect(() => broker.access.subjects(sam)).toThrow(denied);
      expect(() => broker.access.check(sam, { role: "editor" }, doc.id)).toThrow(denied);
    }
    const claude = broker.principal({
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    });
    expect(() => broker.access.check(claude, { role: "editor" }, doc.id)).toThrow();
    expect(answers({ id: claude.id }, doc.id)).toMatchObject({
      write: "yes 1/1",
      publish: "no 0/0",
      delete: "no 0/0",
      share: "no 0/0",
    });
  });
});
