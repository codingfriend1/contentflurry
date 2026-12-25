import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
let dir: string;
let broker: Broker;
const open = () =>
  new Broker({ db: openDatabase(join(dir, "site.db")), backupDir: join(dir, "backups") });
const live = (type: string, data: Record<string, unknown>) =>
  broker.publish(owner, broker.createDraft(owner, type, data).id);
const at = (path: string) => {
  const m = broker.paths.resolve(owner, path);
  return m.kind === "redirect" ? `to ${m.to}` : m.kind;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cf-addresses-"));
  broker = open();
  live("posts", { title: "Hello", slug: "hello" });
  live("tags", { name: "Hope", slug: "hope" });
});

describe("addresses", () => {
  it("moves live pages and redirects the old addresses in one hop, however often", () => {
    broker.redirects.save(owner, "/2020/hello/", "/blog/hello");
    const tags: string[] = [];
    broker.onPublicChange((t) => tags.push(...t));
    expect(broker.addresses.update(owner, { posts: "/Articles/" })).toEqual({ moved: 1 });
    expect(tags).toEqual(expect.arrayContaining(["routes", "type:posts"]));
    expect(broker.types.posts?.route).toBe("/articles/:slug");
    expect(at("/articles/hello")).toBe("document");
    expect(at("/blog/hello")).toBe("to /articles/hello");
    expect(at("/2020/hello/")).toBe("to /articles/hello");

    broker.addresses.update(owner, { posts: "news/all" });
    expect(at("/blog/hello")).toBe("to /news/all/hello");
    expect(at("/articles/hello")).toBe("to /news/all/hello");

    broker.addresses.update(owner, { posts: "blog" });
    expect(at("/blog/hello")).toBe("document");
    expect(at("/articles/hello")).toBe("to /blog/hello");
    expect(broker.redirects.find(owner).every((r) => r.from !== r.to)).toBe(true);
  });

  it("publishes new pages there, and can put a kind at the top", () => {
    broker.addresses.update(owner, { posts: "" });
    live("posts", { title: "Second", slug: "second" });
    expect(at("/second")).toBe("document");
    expect(at("/hello")).toBe("document");
  });

  it("lets two kinds swap places", () => {
    live("tags", { name: "Hello", slug: "hello" });
    broker.redirects.save(owner, "/old-post", "/blog/hello");
    broker.redirects.save(owner, "/old-tag", "/tag/hello");
    broker.addresses.update(owner, { posts: "tag", tags: "blog" });
    expect(at("/old-post")).toBe("to /tag/hello");
    expect(at("/old-tag")).toBe("to /blog/hello");
    expect(at("/tag/hello")).toBe("document");
  });

  it("moves nothing when two pages would meet", () => {
    live("pages", { title: "Hello", slug: "hello" });
    expect(() => broker.addresses.update(owner, { posts: "", tags: "topics" })).toThrow(/\/hello/);
    expect(at("/blog/hello")).toBe("document");
    expect(at("/tag/hope")).toBe("document");
    expect(broker.types.tags?.route).toBe("/tag/:slug");
  });

  it("refuses addresses the site uses itself, and ones that aren't addresses", () => {
    for (const bad of [
      "admin",
      "api/v1",
      "media",
      "account",
      "_cf",
      "a b",
      "../x",
      "a/b/c/d",
      ":slug",
    ])
      expect(() => broker.addresses.update(owner, { posts: bad }), bad).toThrow(/can't live under/);
    expect(() => broker.addresses.update(owner, { pages: "x" })).toThrow(/content type/);
  });

  it("is only for people who can publish site settings", () => {
    const author: Principal = {
      id: "user:author",
      kind: "user",
      name: "Author",
      roles: ["writer"],
    };
    expect(() => broker.addresses.update(author, { posts: "x" })).toThrow(/not allowed/);
    const agent: Principal = { id: "agent:x", kind: "agent", name: "Agent", roles: ["claude"] };
    expect(() => broker.addresses.update(agent, { posts: "x" })).toThrow(/can't/);
  });

  it("is seen by another process, and comes back with a backup", async () => {
    const other = open();
    expect(other.types.posts?.route).toBe("/blog/:slug");
    const backup = broker.backups.create(owner);
    broker.addresses.update(owner, { posts: "articles" });
    expect(other.types.posts?.route).toBe("/articles/:slug");
    await broker.backups.restore(owner, backup.name);
    expect(broker.types.posts?.route).toBe("/blog/:slug");
    expect(at("/blog/hello")).toBe("document");
  });
});
