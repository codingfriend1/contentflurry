import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", roles: ["owner"] };
const author: Principal = { id: "u-author", kind: "user", name: "Author", roles: ["writer"] };
const contributor: Principal = {
  id: "u-contrib",
  kind: "user",
  name: "Contributor",
  roles: ["writer"],
};
const agent: Principal = { id: "a-claude", kind: "agent", name: "Claude", roles: ["claude"] };
const render: Principal = {
  id: "render",
  kind: "system",
  name: "Renderer",
  permissions: [
    {
      can: ["see"],
      tables: ["all"],
      fields: ["all"],
      whose: "any",
      if: { published: true },
    },
  ],
};

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

let broker: Broker;
let tick = 0;
beforeEach(() => {
  tick = 0;
  broker = new Broker({
    db: openDatabase(":memory:"),
    clock: () => new Date(Date.UTC(2026, 11, 14, 0, 0, tick++)),
  });
});

describe("document lifecycle", () => {
  it("draft → publish → edit → rollback → publish", () => {
    const draft = broker.createDraft(owner, "posts", {
      title: "Grace",
      slug: "grace",
      body: doc("v1"),
    });
    expect(draft.status).toBe("draft");
    expect(() => broker.get(render, draft.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC001" }),
    );

    const live = broker.publish(owner, draft.id);
    expect(live.status).toBe("published");
    expect(broker.paths.resolve(render, "/blog/grace")).toMatchObject({
      kind: "document",
      doc: { id: draft.id },
    });

    const edited = broker.updateDraft(
      owner,
      draft.id,
      { body: doc("v2") },
      { baseVersionId: live.versionId },
    );
    expect(edited.status).toBe("published_with_changes");
    // The live site keeps showing v1 until the edit is published.
    expect(broker.get(render, draft.id).data.body).toEqual(doc("v1"));

    broker.publish(owner, draft.id);
    expect(broker.get(render, draft.id).data.body).toEqual(doc("v2"));

    const now = broker.get(owner, draft.id);
    broker.updateDraft(owner, draft.id, { excerpt: "New" }, { baseVersionId: now.versionId });
    const restored = broker.history.revert(owner, draft.id, live.versionId);
    expect(restored.data.body).toEqual(doc("v1"));
    expect(restored.data.excerpt).toBeUndefined();
    broker.publish(owner, draft.id);
    expect(broker.get(render, draft.id).data.body).toEqual(doc("v1"));

    const history = broker.history.find(owner, draft.id);
    expect(history).toHaveLength(4);
    expect(history[0]?.message).toMatch(/^Restored version/);
    expect(history.filter((v) => v.published)).toHaveLength(1);
  });

  it("discards pending changes", () => {
    const d = broker.createDraft(owner, "pages", { title: "About", slug: "about" });
    const live = broker.publish(owner, d.id);
    broker.updateDraft(owner, d.id, { title: "About me" }, { baseVersionId: live.versionId });
    const back = broker.discardDraft(owner, d.id);
    expect(back.status).toBe("published");
    expect(back.data.title).toBe("About");
  });

  it("unpublishing keeps the content as a draft", () => {
    const d = broker.createDraft(owner, "pages", { title: "Old", slug: "old" });
    broker.publish(owner, d.id);
    const archived = broker.unpublish(owner, d.id);
    expect(archived.status).toBe("archived");
    expect(archived.data.title).toBe("Old");
    expect(broker.paths.resolve(render, "/old")).toEqual({ kind: "none" });
  });

  it("rejects a save based on an old version", () => {
    const d = broker.createDraft(owner, "posts", { title: "A", slug: "a" });
    broker.updateDraft(owner, d.id, { title: "B" }, { baseVersionId: d.versionId });
    expect(() =>
      broker.updateDraft(owner, d.id, { title: "C" }, { baseVersionId: d.versionId }),
    ).toThrow(expect.objectContaining({ code: "CF-DOC003" }));
  });

  it("validates drafts loosely and publishes strictly", () => {
    expect(() => broker.createDraft(owner, "posts", { title: 5 })).toThrow(
      expect.objectContaining({ code: "CF-DOC002" }),
    );
    expect(() => broker.createDraft(owner, "posts", { nope: 1 })).toThrow(
      expect.objectContaining({ code: "CF-DOC002" }),
    );
    const d = broker.createDraft(owner, "posts", { slug: "no-title-yet" });
    expect(() => broker.publish(owner, d.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC002" }),
    );
  });

  it("still edits a document saved with a field its type no longer has", () => {
    const db = openDatabase(":memory:");
    broker = new Broker({ db, clock: () => new Date(Date.UTC(2026, 11, 14, 0, 0, tick++)) });
    const d = broker.createDraft(owner, "design", { themeSettings: { a: { header: "split" } } });
    // As saved when the type still had a "style" field.
    db.prepare("UPDATE versions SET data = ? WHERE id = ?").run(
      JSON.stringify({ style: "night", themeSettings: { a: { header: "split" } } }),
      d.versionId,
    );
    const v = broker.updateDraft(
      owner,
      d.id,
      { themeSettings: { a: { header: "centered" } } },
      {
        baseVersionId: d.versionId,
      },
    );
    expect(v.data).toEqual({ themeSettings: { a: { header: "centered" } } });
    // Unknown fields sent now are still refused.
    expect(() =>
      broker.updateDraft(owner, d.id, { style: "night" }, { baseVersionId: v.versionId }),
    ).toThrow(expect.objectContaining({ code: "CF-DOC002" }));
  });

  it("rejects unknown types", () => {
    expect(() => broker.createDraft(owner, "widget", {})).toThrow(
      expect.objectContaining({ code: "CF-DOC005" }),
    );
  });
});

describe("routes and redirects", () => {
  it("creates a 301 when a published slug changes, without chains", () => {
    const d = broker.createDraft(owner, "posts", { title: "One", slug: "one" });
    let v = broker.publish(owner, d.id);
    v = broker.updateDraft(owner, d.id, { slug: "two" }, { baseVersionId: v.versionId });
    v = broker.publish(owner, d.id);
    v = broker.updateDraft(owner, d.id, { slug: "three" }, { baseVersionId: v.versionId });
    broker.publish(owner, d.id);
    expect(broker.paths.resolve(render, "/blog/one")).toEqual({
      kind: "redirect",
      to: "/blog/three",
      status: 301,
    });
    expect(broker.paths.resolve(render, "/blog/two")).toEqual({
      kind: "redirect",
      to: "/blog/three",
      status: 301,
    });
    expect(broker.paths.resolve(render, "/blog/three").kind).toBe("document");
  });

  it("refuses two documents at the same address", () => {
    const a = broker.createDraft(owner, "pages", { title: "A", slug: "same" });
    broker.publish(owner, a.id);
    // The unique slug index stops a second live draft with the same slug outright.
    expect(() => broker.createDraft(owner, "pages", { title: "B", slug: "same" })).toThrow();
    const cat = broker.createDraft(owner, "categories", { name: "Same", slug: "x" });
    broker.publish(owner, cat.id);
    expect(broker.paths.resolve(render, "/category/x").kind).toBe("document");
  });
});

describe("queries", () => {
  it("lists published documents by indexed fields only", () => {
    for (const [slug, day] of [
      ["a", 3],
      ["b", 1],
      ["c", 2],
    ] as const) {
      const d = broker.createDraft(owner, "posts", {
        title: slug,
        slug,
        publishedAt: `2026-01-0${day}T00:00:00.000Z`,
      });
      broker.publish(owner, d.id);
    }
    broker.createDraft(owner, "posts", { title: "draft", slug: "d" });
    const list = broker.find(render, "posts", { sort: { publishedAt: -1 } });
    expect(list.map((d) => d.slug)).toEqual(["a", "c", "b"]);
    expect(broker.bySlug(render, "posts", "c")?.data.title).toBe("c");
    expect(broker.find(owner, "posts", { drafts: true })).toHaveLength(4);
    expect(() => broker.find(render, "posts", { query: { title: "a" } })).toThrow(
      expect.objectContaining({ code: "CF-QRY001" }),
    );
  });

  it("gives only the fields asked for, as they were saved", () => {
    const d = broker.createDraft(owner, "posts", {
      title: 'Soup "hot"',
      slug: "soup",
      body: doc("Long words"),
      featured: true,
    });
    broker.publish(owner, d.id);
    broker.updateDraft(
      owner,
      d.id,
      { title: "Stew", featured: false },
      { baseVersionId: d.versionId },
    );
    const fields = ["title", "featured", "body", "nothing"];
    expect(broker.find(render, "posts", { fields })[0]?.data).toEqual({
      title: 'Soup "hot"',
      featured: true,
      body: doc("Long words"),
    });
    expect(
      broker.find(owner, "posts", { fields: ["title", "featured"], drafts: true })[0],
    ).toMatchObject({
      slug: "soup",
      data: { title: "Stew", featured: false },
    });
    expect(broker.find(render, "posts", { fields: [] })[0]?.data).toEqual({});
  });
});

describe("references", () => {
  it("blocks trashing a document that is still used", () => {
    const cat = broker.createDraft(owner, "categories", { name: "Faith", slug: "faith" });
    broker.publish(owner, cat.id);
    const post = broker.createDraft(owner, "posts", {
      title: "P",
      slug: "p",
      categories: [cat.id],
    });
    expect(broker.whereUsed(cat.id)).toEqual([post.id]);
    expect(() => broker.trash.put(owner, cat.id)).toThrow(
      expect.objectContaining({ code: "CF-DOC006" }),
    );
    broker.trash.put(owner, post.id);
    broker.trash.put(owner, cat.id);
    expect(() => broker.get(owner, cat.id)).toThrow(expect.objectContaining({ code: "CF-DOC001" }));
  });
});

describe("permissions (checked in the broker)", () => {
  it("agents propose drafts but cannot publish or delete", () => {
    const d = broker.createDraft(agent, "posts", { title: "From Claude", slug: "from-claude" });
    expect(() => broker.publish(agent, d.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH011" }),
    );
    expect(() => broker.trash.put(agent, d.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH011" }),
    );
    broker.publish(owner, d.id);
    // The refusals are kept too, so an investigation can see what an agent tried.
    expect(broker.activity.find(owner).entries.map((e) => e.action)).toEqual([
      "content.publish",
      "request.denied",
      "request.denied",
      "content.create",
    ]);
  });

  it("refuses asking a collection the same way, and keeps that refusal too", () => {
    expect(() => broker.asPerson(agent).content.roles.find()).toThrow(
      expect.objectContaining({ code: "CF-AUTH011" }),
    );
    const last = broker.activity.find(owner).entries[0];
    expect(last).toMatchObject({ action: "request.denied", summary: "Not allowed to see roles" });
  });

  it("an explicit grant lets an agent publish and trash, but never manage people or settings", () => {
    const granted: Principal = {
      ...agent,
      permissions: [
        { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "any", if: true },
        { can: ["write"], tables: ["posts"], fields: ["published"], whose: "any", if: true },
        { can: ["delete"], tables: ["all"], whose: "any", if: true },
        {
          can: ["see", "create", "write", "delete", "share"],
          tables: ["all"],
          fields: ["all", "published"],
          whose: "any",
          if: true,
        },
      ],
    };
    const d = broker.createDraft(granted, "posts", { title: "Ok", slug: "ok" });
    expect(broker.publish(granted, d.id).status).toBe("published");
    broker.trash.put(granted, d.id);
    for (const part of ["people", "settings", "backups", "activity", "plugins"])
      expect(broker.may(granted, "write", part)).toBe(false);
  });

  it("people keep to their own items when their role says so; writers can't publish", () => {
    broker.principal(owner);
    const id = broker.roles.create(owner, {
      name: "Author",
      permissions: [
        {
          can: ["create", "write"],
          tables: ["posts"],
          fields: ["all", "published"],
          whose: "own",
          if: true,
        },
      ],
    }).id;
    const author: Principal = { id: "u-own", kind: "user", name: "Author", roles: [id] };
    const mine = broker.createDraft(author, "posts", { title: "Mine", slug: "mine" });
    broker.publish(author, mine.id);
    const theirs = broker.createDraft(owner, "posts", { title: "Theirs", slug: "theirs" });
    expect(() =>
      broker.updateDraft(author, theirs.id, { title: "x" }, { baseVersionId: theirs.versionId }),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
    const c = broker.createDraft(contributor, "posts", { title: "C", slug: "c" });
    expect(() => broker.publish(contributor, c.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
  });

  it("render contexts never see drafts", () => {
    const d = broker.createDraft(owner, "posts", { title: "Secret", slug: "secret" });
    expect(() => broker.get(render, d.id, { drafts: true })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    expect(() => broker.find(render, "posts", { drafts: true })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    expect(() => broker.activity.find(render).entries).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
  });

  it("starts with roles that open this much of other people's posts", () => {
    const { id } = broker.createDraft(owner, "posts", { title: "Theirs", slug: "theirs" });
    const opened = Object.fromEntries(
      broker.roles.find(owner).map((role) => {
        const p: Principal = {
          id: `u-${role.id}`,
          kind: "user",
          name: role.name,
          roles: [role.id],
        };
        const verbs = ["read", "see", "write", "publish", "delete"] as const;
        const can: string[] = verbs.filter((verb) => broker.may(p, verb, { id }));
        if (broker.may(p, "write", "html")) can.push("html");
        return [role.id, can.join(" ")];
      }),
    );
    expect(opened).toEqual({
      owner: "read see write publish delete html",
      manager: "read see write publish delete html",
      editor: "read see write publish delete",
      writer: "read",
      designer: "read",
      community: "read",
      reviewer: "read see",
      claude: "read see write",
    });
  });
});

describe("stored principals", () => {
  it("only someone who manages people changes what an agent can do, and it's audited", () => {
    const claude = () => broker.principal({ id: "a-claude", kind: "agent", name: "Claude" });
    broker.principal(owner);
    expect(claude().roles).toEqual(["claude"]);
    const id = broker.roles.create(owner, {
      name: "Publishes posts",
      permissions: [
        {
          can: ["create", "write"],
          tables: ["posts"],
          fields: ["all", "published"],
          whose: "any",
          if: true,
        },
      ],
    }).id;
    expect(() => broker.agents.update(author, "a-claude", { roles: [id] })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    broker.agents.update(owner, "a-claude", { roles: [id] });
    const d = broker.createDraft(claude(), "posts", { title: "T", slug: "t" });
    expect(broker.publish(claude(), d.id).status).toBe("published");
    expect(broker.activity.find(owner).entries.some((e) => e.action === "principal.roles")).toBe(
      true,
    );
  });
});

describe("saving without changes", () => {
  it("an autosave with nothing changed leaves a published page as it was", () => {
    const d = broker.createDraft(owner, "posts", { title: "Same", slug: "same", body: doc("v1") });
    const live = broker.publish(owner, d.id);
    const after = broker.updateDraft(
      owner,
      d.id,
      { body: doc("v1") },
      { baseVersionId: live.versionId, autosave: true },
    );
    expect(after.status).toBe("published");
    expect(after.versionId).toBe(live.versionId);
  });

  it("blank fields an import left out don't count as changes once the edit page sends them", () => {
    const d = broker.createDraft(owner, "posts", { title: "Imported", slug: "imported" });
    const live = broker.publish(owner, d.id);
    const filled = {
      title: "Imported",
      slug: "imported",
      cover: null,
      featured: false,
      categories: [],
      body: { type: "doc", content: [{ type: "paragraph" }] },
    };
    const edited = broker.updateDraft(
      owner,
      d.id,
      { ...filled, title: "Other" },
      { baseVersionId: live.versionId },
    );
    expect(edited.status).toBe("published_with_changes");
    const back = broker.updateDraft(owner, d.id, filled, { baseVersionId: edited.versionId });
    expect(back.status).toBe("published");
    expect(back.versionId).toBe(live.versionId);
    // A real change to one of them still counts.
    const featured = broker.updateDraft(
      owner,
      d.id,
      { featured: true },
      { baseVersionId: live.versionId },
    );
    expect(featured.status).toBe("published_with_changes");
  });

  it("editing back to exactly what's live shows the page as published again", () => {
    const d = broker.createDraft(owner, "posts", { title: "Back", slug: "back", body: doc("v1") });
    const live = broker.publish(owner, d.id);
    const edited = broker.updateDraft(
      owner,
      d.id,
      { body: doc("v2") },
      { baseVersionId: live.versionId, autosave: true },
    );
    expect(edited.status).toBe("published_with_changes");
    const reverted = broker.updateDraft(
      owner,
      d.id,
      { body: doc("v1") },
      { baseVersionId: edited.versionId, autosave: true },
    );
    expect(reverted.status).toBe("published");
    expect(reverted.versionId).toBe(live.versionId);
  });
});

it("says so when a slug is taken, and lets an item keep its own", () => {
  const soup = broker.createDraft(owner, "posts", { title: "Soup", slug: "soup" });
  const taken = expect.objectContaining({ code: "CF-DOC004" });
  expect(() => broker.createDraft(owner, "posts", { title: "Other", slug: "soup" })).toThrow(taken);
  const stew = broker.createDraft(owner, "posts", { title: "Stew", slug: "stew" });
  const at = { baseVersionId: stew.versionId };
  expect(() => broker.updateDraft(owner, stew.id, { slug: "soup" }, at)).toThrow(taken);
  expect(broker.updateDraft(owner, stew.id, { title: "Stew!" }, at).slug).toBe("stew");
  broker.trash.put(owner, soup.id);
  expect(broker.createDraft(owner, "posts", { title: "New", slug: "soup" }).slug).toBe("soup");
});

it("makes a slug from the title when there's none, and numbers it when it's taken", () => {
  const slugs = ["Soup of the day", "Soup of the day!", "漢字", "漢字"].map(
    (title) => broker.createDraft(owner, "posts", { title }).slug,
  );
  expect(slugs).toEqual(["soup-of-the-day", "soup-of-the-day-2", "post", "post-2"]);
  // Nothing of it yet, so it waits. Emptied, it's made again. Its own isn't in its way.
  const doc = broker.createDraft(owner, "posts", { slug: "" });
  expect(doc.slug).toBeNull();
  const named = broker.updateDraft(
    owner,
    doc.id,
    { title: "Stew" },
    { baseVersionId: doc.versionId },
  );
  expect(named.slug).toBe("stew");
  const again = { slug: null, title: "Stew again" };
  const then = broker.updateDraft(owner, doc.id, again, { baseVersionId: named.versionId });
  expect(then.slug).toBe("stew-again");
  const same = broker.updateDraft(owner, doc.id, { slug: "" }, { baseVersionId: then.versionId });
  expect(same.slug).toBe("stew-again");
  // Not where a page of another kind is.
  broker.publish(owner, broker.createDraft(owner, "pages", { title: "About", slug: "about" }).id);
  expect(broker.createDraft(owner, "pages", { title: "About" }).slug).toBe("about-2");
});
