import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Query } from "@contentflurry/schema/content";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const site: Principal = {
  id: "system:render",
  kind: "system",
  name: "Site",
  permissions: [
    {
      can: ["see"],
      tables: ["all"],
      fields: ["all"],
      whose: "any",
      if: { published: true },
    },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
};
const member: Principal = { ...site, id: "system:render-member", member: true };
const plugin: Principal = {
  id: "plugin:x",
  kind: "plugin",
  name: "X",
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
const missing = expect.objectContaining({ code: "CF-DOC001" });
const refused = expect.objectContaining({ code: "CF-MEM009" });
const notAllowed = expect.objectContaining({ code: "CF-AUTH001" });

let dir: string;
let broker: Broker;
const open = () =>
  new Broker({
    db: openDatabase(join(dir, "site.db")),
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
  });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-audience-"));
  broker = open();
  broker.principal(owner);
});

const post = (slug: string, more: Record<string, unknown> = {}) =>
  broker.createDraft(owner, "posts", { title: slug, slug, ...more }).id;
const live = (slug: string, more: Record<string, unknown> = {}, members = false) => {
  const id = post(slug, more);
  if (members) broker.sharing.setAudience(owner, id, "members");
  broker.publish(owner, id);
  return id;
};
const slugs = (p: Principal) => broker.find(p, "posts").map((d) => d.slug);
const finds = (p: Principal, words: string) => broker.search.find(p, words).map((r) => r.doc.slug);
const pathOf = (id: string) => `/blog/${broker.get(owner, id).slug}`;

describe("finding through a link", () => {
  const through = (p: Principal, query: Query, more = {}) =>
    broker.find(p, "posts", { query, ...more }).map((d) => d.slug);
  const category = (slug: string, members = false) => {
    const { id } = broker.createDraft(owner, "categories", { name: slug, slug });
    if (members) broker.sharing.setAudience(owner, id, "members");
    broker.publish(owner, id);
    return id;
  };

  it("takes what the other item has to have", () => {
    const [dinner, lunch] = [category("dinner"), category("lunch")];
    live("soup", { categories: [dinner, lunch] });
    live("toast", { categories: [lunch] });
    live("plain");
    expect(through(site, { categories: { slug: "dinner" } })).toEqual(["soup"]);
    expect(through(site, { categories: { slug: "lunch" } }).sort()).toEqual(["soup", "toast"]);
    expect(through(site, { categories: { slug: "lunch" }, slug: "toast" })).toEqual(["toast"]);
    expect(through(site, { categories: { slug: "nope" } })).toEqual([]);
  });

  it("goes as deep as the links do", () => {
    const page = (slug: string, parent?: string) => {
      const { id } = broker.createDraft(owner, "pages", { title: slug, slug, parent });
      broker.publish(owner, id);
      return id;
    };
    page("c", page("b", page("a")));
    const query = { parent: { parent: { slug: "a" } } };
    expect(broker.find(site, "pages", { query }).map((d) => d.slug)).toEqual(["c"]);
    expect(broker.typesIn("posts", { categories: { slug: "x" } })).toEqual(["posts", "categories"]);
  });

  it("finds nothing through what someone can't open", () => {
    live("soup", { categories: [category("club", true)] });
    const where = { categories: { slug: "club" } };
    expect(through(site, where)).toEqual([]);
    expect(through(member, where)).toEqual(["soup"]);
    const { id } = broker.createDraft(owner, "categories", { name: "Soon", slug: "soon" });
    live("cake", { categories: [id] });
    expect(through(site, { categories: { slug: "soon" } })).toEqual([]);
    expect(through(owner, { categories: { slug: "soon" } }, { drafts: true })).toEqual(["cake"]);
    const onlyPosts: Principal = {
      ...plugin,
      permissions: [
        { can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: { published: true } },
      ],
    };
    expect(() => through(onlyPosts, where)).toThrow();
  });

  it("says when a field doesn't link to anything", () => {
    expect(() => through(site, { slug: { slug: "x" } })).toThrow(
      expect.objectContaining({ code: "CF-QRY002" }),
    );
  });
});

describe("a page only members can open", () => {
  it("is left out of every way to read live content, except for members and who works here", () => {
    live("open");
    const id = live("hidden", { excerpt: "zanzibar" }, true);
    const key = broker.keys.who(
      broker.keys.create(owner, { name: "K", roles: ["writer"], publish: false, days: 30 }),
    ) as Principal;
    const claude = broker.principal({
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    });
    for (const p of [site, plugin, key]) {
      expect(() => broker.get(p, id)).toThrow(missing);
      expect(slugs(p)).toEqual(["open"]);
      expect(broker.find(p, "posts", { query: { slug: "hidden" } })).toEqual([]);
      expect(broker.bySlug(p, "posts", "hidden")).toBeNull();
      expect(broker.paths.resolve(p, pathOf(id))).toEqual({ kind: "private" });
      expect(finds(p, "zanzibar")).toEqual([]);
      expect(broker.choices(p, "posts").map((c) => c.name)).toEqual(["open"]);
    }
    for (const p of [member, owner, claude]) {
      expect(broker.get(p, id).audience).toBe("members");
      expect(slugs(p)).toEqual(["hidden", "open"]);
      expect(broker.paths.resolve(p, pathOf(id)).kind).toBe("document");
      expect(finds(p, "zanzibar")).toEqual(["hidden"]);
    }
  });

  it("can be read by a key that may see drafts anyway", () => {
    const id = live("hidden", {}, true);
    const key = broker.keys.who(
      broker.keys.create(owner, { name: "K", roles: ["reviewer"], publish: false, days: 30 }),
    ) as Principal;
    expect(broker.get(key, id).slug).toBe("hidden");
    expect(slugs(key)).toEqual(["hidden"]);
  });

  it("doesn't give itself away through search, by its name on other pages or how typos are fixed", () => {
    const category = broker.createDraft(owner, "categories", {
      name: "Zanzibar",
      slug: "zanzibar",
    });
    broker.publish(owner, category.id);
    const article = live("article", { categories: [category.id] });
    expect(broker.get(owner, article).data.categories).toEqual([category.id]);
    expect(finds(site, "zanzibar")).toContain("article");
    broker.sharing.setAudience(owner, category.id, "members");
    expect(finds(site, "zanzibar")).toEqual([]);
    broker.sharing.setAudience(owner, category.id, "everyone");
    expect(finds(site, "zanzibar")).toContain("article");

    // "gardens" is only on the private page, so to a guest it's a typo like any other.
    live("garden-post", { excerpt: "wardens everywhere" });
    live("secret", { excerpt: "gardenz everywhere" }, true);
    expect(finds(site, "gardenz")).toEqual(finds(site, "gardenx"));
    expect(finds(member, "gardenz")).toEqual(["secret"]);
  });

  it("is settled apart from versions, at once, by people who may publish", () => {
    const id = live("pages");
    const before = broker.history.find(owner, id)[0]?.id as string;
    const tags: string[] = [];
    broker.onPublicChange((t) => tags.push(...t));
    broker.sharing.setAudience(owner, id, "members");
    expect(tags).toEqual(expect.arrayContaining([`doc:${id}`, "type:posts", "paths", "search"]));
    broker.updateDraft(owner, id, { title: "New" }, { baseVersionId: before });
    broker.publish(owner, id);
    broker.history.revert(owner, id, before);
    broker.publish(owner, id);
    broker.unpublish(owner, id);
    broker.publish(owner, id);
    expect(broker.get(owner, id).audience).toBe("members");
    expect(broker.activity.find(owner).entries.some((e) => e.action === "content.audience")).toBe(
      true,
    );

    const writer = broker.invites.accept(
      broker.invites.create(owner, { name: "Wren", roles: ["writer"] }),
    ).principal;
    broker.sharing.set(owner, id, [writer.id]);
    expect(() => broker.sharing.setAudience(writer, id, "everyone")).toThrow(notAllowed);
  });

  it("is never opened by an agent, whatever it's allowed, nor set on something without a page", () => {
    const id = live("pages", {}, true);
    const claude = broker.principal({
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    });
    const strong: Principal = {
      ...claude,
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
    expect(() => broker.sharing.setAudience(strong, id, "everyone")).toThrow(refused);
    const menu = broker.createDraft(owner, "menus", { name: "main", slug: "main", items: [] });
    expect(() => broker.sharing.setAudience(owner, menu.id, "members")).toThrow(refused);
  });

  it("keeps its images to members, unless an open page shows them too", () => {
    const cover = broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "a.jpg",
    }).id;
    const id = live("pages", { cover }, true);
    const seen = () => [broker.images.isPublic(cover), broker.images.isForMembers(cover)];
    expect(seen()).toEqual([false, true]);
    const other = live("other", { cover });
    expect(seen()).toEqual([true, true]);
    broker.unpublish(owner, other);
    broker.sharing.setAudience(owner, id, "everyone");
    expect(seen()).toEqual([true, false]);
  });

  it("isn't on the site as far as webhooks know", () => {
    const hook = broker.webhooks.create(owner, {
      name: "Chat",
      url: "https://tool.example/in",
      events: ["content.published", "content.updated", "content.unpublished", "content.trashed"],
    });
    const told = () =>
      broker.webhooks
        .deliveries(owner, hook.id)
        .map((d) => d.event)
        .reverse();
    const id = live("pages", {}, true);
    expect(told()).toEqual([]);
    broker.sharing.setAudience(owner, id, "everyone");
    broker.sharing.setAudience(owner, id, "members");
    broker.trash.put(owner, id);
    expect(told()).toEqual(["content.published", "content.unpublished"]);
  });

  it("stays private when a backup from before that is restored", async () => {
    const id = live("pages");
    const kept = live("kept", {}, true);
    const backup = broker.backups.create(owner);
    broker.sharing.setAudience(owner, id, "members");
    broker.sharing.setAudience(owner, kept, "everyone");
    await broker.backups.restore(owner, backup.name);
    expect(slugs(site)).toEqual([]);
    expect(broker.get(owner, id).audience).toBe("members");
    expect(finds(site, "pages")).toEqual([]);
  });
});

describe("a page only the team can open", () => {
  const forTeam = (slug: string, more: Record<string, unknown> = {}) => {
    const id = post(slug, more);
    broker.sharing.setAudience(owner, id, "team");
    broker.publish(owner, id);
    return id;
  };

  it("isn't there for anyone else, members included", () => {
    live("open");
    const id = forTeam("plans", { excerpt: "zanzibar" });
    for (const p of [site, member, plugin]) {
      expect(() => broker.get(p, id)).toThrow(missing);
      expect(slugs(p)).toEqual(["open"]);
      expect(broker.paths.resolve(p, "/blog/plans")).toEqual({ kind: "none" });
      expect(finds(p, "zanzibar")).toEqual([]);
      expect(finds(p, "zanzibaz")).toEqual([]);
      expect(broker.choices(p, "posts").map((c) => c.name)).toEqual(["open"]);
    }
    expect(broker.paths.resolve(owner, "/blog/plans").kind).toBe("document");
    expect(finds(owner, "zanzibar")).toEqual(["plans"]);
  });

  it("isn't given away by an old address that leads to it", () => {
    const id = live("old-name");
    const { versionId } = broker.get(owner, id);
    broker.updateDraft(owner, id, { slug: "new-name" }, { baseVersionId: versionId });
    broker.publish(owner, id);
    expect(broker.paths.resolve(site, "/blog/old-name").kind).toBe("redirect");
    broker.sharing.setAudience(owner, id, "team");
    expect(broker.paths.resolve(site, "/blog/old-name")).toEqual({ kind: "none" });
    expect(broker.paths.resolve(member, "/blog/old-name")).toEqual({ kind: "none" });
    expect(broker.paths.resolve(owner, "/blog/old-name").kind).toBe("redirect");
  });

  it("doesn't share its name with pages for members, or its images", () => {
    const { id: category } = broker.createDraft(owner, "categories", {
      name: "Zebra",
      slug: "zebra",
    });
    broker.sharing.setAudience(owner, category, "team");
    broker.publish(owner, category);
    live("club", { categories: [category] }, true);
    forTeam("ours", { categories: [category] });
    expect(finds(member, "zebra")).toEqual([]);
    expect(finds(owner, "zebra")).toEqual(expect.arrayContaining(["ours"]));
    expect(finds(owner, "zebra")).not.toContain("club");
    const cover = broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1]),
      filename: "a.jpg",
    }).id;
    forTeam("pictured", { cover });
    expect([broker.images.isPublic(cover), broker.images.isForMembers(cover)]).toEqual([
      false,
      false,
    ]);
  });

  it("is never opened to more people by restoring a backup", async () => {
    const id = live("a");
    const kept = forTeam("b");
    const backup = broker.backups.create(owner);
    broker.sharing.setAudience(owner, id, "team");
    broker.sharing.setAudience(owner, kept, "members");
    await broker.backups.restore(owner, backup.name);
    expect(slugs(member)).toEqual([]);
    expect([id, kept].map((x) => broker.get(owner, x).audience)).toEqual(["team", "team"]);
  });
});
