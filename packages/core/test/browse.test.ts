import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const reader: Principal = { id: "user:r", kind: "user", name: "Reader" };

describe("browse", () => {
  it("filters by author, which is whoever made it", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.principal(owner);
    const sam = broker.acceptInvite(
      broker.createInvite(owner, { name: "Sam", roles: ["writer"] }),
      {
        name: "Sam",
      },
    ).principal;
    const jane = broker.addPerson(owner, { name: "Jane" });
    broker.createDraft(owner, "posts", { title: "Mine", slug: "mine" });
    broker.createDraft(owner, "posts", { title: "Hers", slug: "hers" }, { by: jane });
    broker.createDraft(sam, "posts", { title: "His", slug: "his" });
    expect(broker.authors(owner, "posts")).toEqual([
      { id: jane, name: "Jane" },
      { id: owner.id, name: "Owner" },
      { id: sam.id, name: "Sam" },
    ]);
    const by = (author: string) =>
      broker.browse(owner, "posts", { author }).docs.map((d) => d.data.title);
    expect(by(owner.id)).toEqual(["Mine"]);
    expect(by(jane)).toEqual(["Hers"]);
    expect(by(sam.id)).toEqual(["His"]);
    expect(() => broker.authors(reader, "posts")).toThrow();
    // Only who manages people can make something someone else's, and only for someone who's here.
    const as = (p: Principal, id: string) => () =>
      broker.createDraft(p, "posts", { title: "X", slug: "x" }, { by: id });
    expect(as(sam, jane)).toThrow(/not allowed/);
    expect(as(owner, "user:nobody")).toThrow();
    expect(() => broker.addPerson(sam, { name: "Kim" })).toThrow(/not allowed/);
    expect(() => broker.addPerson(owner, { name: "Kim", role: "owner" })).toThrow();
  });

  it("gives an item to someone else, with what their role opens as their own", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.principal(owner);
    const join = (name: string) =>
      broker.acceptInvite(broker.createInvite(owner, { name, roles: ["writer"] }), { name })
        .principal;
    const [sam, kim] = [join("Sam"), join("Kim")];
    const { id } = broker.createDraft(sam, "posts", { title: "Plums", slug: "plums" });
    const live = broker.createDraft(owner, "posts", { title: "Pears", slug: "pears" }).id;
    broker.publish(owner, live);
    broker.share(owner, id, [kim.id]);
    const tags: string[] = [];
    broker.onPublicChange((t) => tags.push(...t));
    broker.setAuthor(owner, live, kim.id);
    expect(tags).toContain(`doc:${live}`);

    expect(broker.setAuthor(owner, id, kim.id).createdBy).toBe(kim.id);
    expect(broker.may(kim, "write", { id })).toBe(true);
    expect(broker.may(sam, "write", { id })).toBe(false);
    expect(broker.sharing(owner, { id })?.filter((x) => x.shared)).toEqual([]);

    expect(() => broker.setAuthor(kim, id, sam.id)).toThrow(/not allowed/);
    broker.removePerson(owner, sam.id);
    expect(() => broker.setAuthor(owner, id, sam.id)).toThrow();
  });

  it("keeps views of a list, for one person or for everyone", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    broker.principal(owner);
    const join = (name: string) =>
      broker.acceptInvite(broker.createInvite(owner, { name, roles: ["editor"] }), { name })
        .principal;
    const [sam, kim] = [join("Sam"), join("Kim")];
    const save = (who: Principal, name: string, shared = false, query = "status=draft") =>
      broker.saveView(who, "posts", { name, query, shared });
    save(sam, " My   drafts ");
    save(sam, "My drafts", false, "status=draft&sort=title");
    save(sam, "To check", true);
    const names = (who: Principal, type = "posts") =>
      broker.savedViews(who, type).map((v) => [v.name, v.query, v.mine]);
    expect(names(sam)).toEqual([
      ["My drafts", "status=draft&sort=title", true],
      ["To check", "status=draft", true],
    ]);
    expect(names(kim)).toEqual([["To check", "status=draft", false]]);
    expect(names(sam, "pages")).toEqual([]);
    expect(() => save(sam, " ")).toThrow(/needs a name/);
    expect(() => save(reader, "Mine")).toThrow(/not allowed/);

    const [own, shared] = broker.savedViews(sam, "posts").map((v) => v.id);
    expect(() => broker.removeView(kim, shared as string)).toThrow(/not allowed/);
    broker.removeView(kim, own as string);
    expect(names(sam)).toHaveLength(2);
    // What they shared outlives them. Their own doesn't.
    broker.removePerson(owner, sam.id);
    expect(names(sam)).toEqual([["To check", "status=draft", false]]);
    broker.removeView(owner, shared as string);
    expect(names(kim)).toEqual([]);
  });

  it("filters by category and tag together, and finds items with none", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    const named = (type: string, name: string) =>
      broker.createDraft(owner, type, { name, slug: name.toLowerCase() }).id;
    const [faith, hope] = [named("categories", "Faith"), named("categories", "Hope")];
    const tag = named("tags", "Short");
    const make = (title: string, data: object) =>
      broker.createDraft(owner, "posts", { title, slug: title.toLowerCase(), ...data });
    make("A", { categories: [faith, hope], tags: [tag] });
    make("B", { categories: [faith] });
    make("C", { categories: [] });
    make("D", {});
    const titles = (linked: Record<string, string>) =>
      broker
        .browse(owner, "posts", { linked, sort: "title" })
        .docs.map((d) => d.data.title)
        .join("");
    expect(titles({ categories: faith })).toBe("AB");
    expect(titles({ categories: hope })).toBe("A");
    expect(titles({ categories: faith, tags: tag })).toBe("A");
    expect(titles({ categories: "none" })).toBe("CD");
    expect(titles({ tags: "none" })).toBe("BCD");
    // Only reference fields can be filtered on; anything else is ignored.
    expect(titles({ title: "A", nothing: "x" })).toBe("ABCD");
  });

  it("searches drafts by title or address, filters by status, sorts and pages", () => {
    let t = 0;
    const broker = new Broker({
      db: openDatabase(":memory:"),
      clock: () => new Date(Date.UTC(2026, 0, 1, 0, 0, t++)),
    });
    const make = (title: string, slug: string) =>
      broker.createDraft(owner, "posts", { title, slug });
    const live = make("Grace alone", "grace-alone");
    broker.publish(owner, live.id);
    const changed = make("Faith and works", "faith");
    broker.publish(owner, changed.id);
    broker.updateDraft(
      owner,
      changed.id,
      { title: "Faith and works (new)" },
      { baseVersionId: broker.get(owner, changed.id).versionId },
    );
    const draft = make("100% grace_notes", "notes");
    const later = make("Later", "later");
    broker.schedulePublish(owner, later.id, new Date(Date.UTC(2030, 0, 1)));

    expect(broker.browse(owner, "posts").total).toBe(4);
    expect(
      broker
        .browse(owner, "posts", { search: "grace" })
        .docs.map((d) => d.id)
        .sort(),
    ).toEqual([live.id, draft.id].sort());
    // % and _ are matched literally, not as wildcards.
    expect(broker.browse(owner, "posts", { search: "100%" }).docs.map((d) => d.id)).toEqual([
      draft.id,
    ]);
    expect(broker.browse(owner, "posts", { search: "gr_ce" }).total).toBe(0);
    expect(broker.browse(owner, "posts", { search: "faith" }).docs[0]?.data.title).toBe(
      "Faith and works (new)",
    );
    expect(broker.browse(owner, "posts", { status: "draft" }).docs.map((d) => d.id)).toEqual([
      draft.id,
    ]);
    expect(broker.browse(owner, "posts", { status: "live" }).docs.map((d) => d.id)).toEqual([
      live.id,
    ]);
    expect(broker.browse(owner, "posts", { status: "changes" }).docs.map((d) => d.id)).toEqual([
      changed.id,
    ]);
    const sched = broker.browse(owner, "posts", { status: "scheduled" });
    expect(sched.docs.map((d) => d.id)).toEqual([later.id]);
    expect(sched.scheduled.has(later.id)).toBe(true);
    expect(broker.browse(owner, "posts", { sort: "title" }).docs.map((d) => d.data.title)).toEqual([
      "100% grace_notes",
      "Faith and works (new)",
      "Grace alone",
      "Later",
    ]);
    const p2 = broker.browse(owner, "posts", { sort: "title", pageSize: 3, page: 2 });
    expect(p2.total).toBe(4);
    expect(p2.docs.map((d) => d.data.title)).toEqual(["Later"]);
    expect(() => broker.browse(reader, "posts")).toThrow();
  });
});
