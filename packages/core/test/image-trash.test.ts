import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal, trashDays } from "../src/index.ts";
import { swapImage } from "../src/media/swap.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const author: Principal = { id: "user:sam", kind: "user", name: "Sam", roles: ["writer"] };
const agent: Principal = {
  id: "agent:x",
  kind: "agent",
  name: "X",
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

let now: Date;
let broker: Broker;
let dir: string;
beforeEach(() => {
  now = new Date("2026-12-15T10:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "cf-imgtrash-"));
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    mediaDir: join(dir, "media"),
    clock: () => now,
  });
});
let n = 0;
const image = (filename: string, by = owner, alt = "") =>
  broker.images.create(by, {
    bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ++n & 255, n >> 8]),
    filename,
    alt,
  });
const later = (days: number) => {
  now = new Date(now.getTime() + days * 86_400_000);
};
const body = (m: { id: string; url: string }, extra: object[] = []) => ({
  type: "doc",
  content: [
    { type: "image", attrs: { src: m.url, alt: "Old words", mediaId: m.id } },
    { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
    ...extra,
  ],
});

describe("putting another image in one's place", () => {
  it("changes live pages at once and leaves unpublished changes unpublished", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg", owner, "New words")];
    const live = broker.createDraft(owner, "posts", {
      title: "Live",
      slug: "live",
      excerpt: "Short",
      cover: a.id,
      body: body(a),
    });
    broker.publish(owner, live.id);
    // Someone is halfway through other changes, including taking the summary out.
    broker.updateDraft(
      owner,
      live.id,
      { title: "Halfway", excerpt: null },
      { baseVersionId: live.versionId },
    );
    const draft = broker.createDraft(owner, "posts", {
      title: "Draft",
      slug: "draft",
      cover: a.id,
    });

    expect(broker.images.swap(owner, a.id, b.id)).toEqual({ changed: 2, live: 1, left: [] });
    const shown = broker.get(owner, live.id);
    expect(shown.data).toMatchObject({ title: "Live", excerpt: "Short", cover: b.id });
    expect(JSON.stringify(shown.data.body)).toContain(b.url);
    expect(JSON.stringify(shown.data.body)).toContain("New words");
    expect(JSON.stringify(shown.data.body)).not.toContain("Old words");
    const waiting = broker.get(owner, live.id, { drafts: true });
    expect(waiting).toMatchObject({ status: "published_with_changes" });
    expect(waiting.data).toMatchObject({ title: "Halfway", cover: b.id });
    expect(waiting.data.excerpt ?? null).toBeNull();
    expect(broker.get(owner, draft.id, { drafts: true }).publishedVersionId).toBeNull();
    expect(broker.images.isPublic(b.id)).toBe(true);
    expect(broker.images.isPublic(a.id)).toBe(false);
  });

  it("keeps a scheduled page scheduled, with the new image", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg")];
    const doc = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon", cover: a.id });
    broker.schedule.publishAt(owner, doc.id, new Date("2026-12-20T10:00:00Z"));
    broker.images.swap(owner, a.id, b.id);
    later(6);
    broker.schedule.publishDue();
    expect(broker.get(owner, doc.id).data.cover).toBe(b.id);
  });

  it("changes only what the person may change, and says what's left", () => {
    const [mine, next] = [image("mine.jpg", author), image("next.jpg", author)];
    const theirs = broker.createDraft(owner, "posts", {
      title: "Not Sam's",
      slug: "x",
      cover: mine.id,
    });
    broker.publish(owner, theirs.id);
    const own = broker.createDraft(author, "posts", { title: "Sam's", slug: "y", cover: mine.id });
    const result = broker.images.swap(author, mine.id, next.id);
    expect(result).toMatchObject({ changed: 1, live: 0 });
    expect(result.left).toHaveLength(1);
    expect(JSON.stringify(result.left)).not.toContain("Not Sam's");
    expect(broker.get(owner, theirs.id).data.cover).toBe(mine.id);
    expect(broker.get(author, own.id, { drafts: true }).data.cover).toBe(next.id);
    expect(broker.images.uses(author, next.id)).toMatchObject([{ title: "Sam's", opens: true }]);
    const [hidden] = broker.images.uses(author, mine.id);
    expect(hidden).toMatchObject({ live: true, opens: false });
    expect(hidden?.title).not.toContain("Not Sam's");
  });

  it("asks for a passkey before anything changes, and refuses agents", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg")];
    const doc = broker.createDraft(owner, "posts", { title: "Live", slug: "live", cover: a.id });
    broker.publish(owner, doc.id);
    expect(() => broker.images.swap(agent, a.id, b.id)).toThrow(/not allowed/);
    expect(() => broker.images.trash(agent, b.id)).toThrow(/not allowed/);
    expect(() => broker.images.swap(owner, a.id, a.id)).toThrow(/can't take this one's place/);
    broker.sensitiveActions.set(owner, ["publish posts"]);
    const draft = broker.createDraft(owner, "posts", { title: "D", slug: "d", cover: a.id });
    expect(() => broker.images.swap({ ...owner, confirmed: false }, a.id, b.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    expect(broker.get(owner, doc.id).data.cover).toBe(a.id);
    expect(broker.get(owner, draft.id, { drafts: true }).data.cover).toBe(a.id);
  });

  it("asks first for a scheduled page too, so its schedule is never cancelled", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg")];
    const doc = broker.createDraft(owner, "posts", { title: "Soon", slug: "soon", cover: a.id });
    broker.schedule.publishAt(owner, doc.id, new Date("2026-12-20T10:00:00Z"));
    broker.sensitiveActions.set(owner, ["publish posts"]);
    expect(() => broker.images.swap({ ...owner, confirmed: false }, a.id, b.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    expect(broker.get(owner, doc.id, { drafts: true }).data.cover).toBe(a.id);
  });

  it("moves old addresses along", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg")];
    broker.redirects.save(owner, "/old.jpg", a.url);
    broker.images.swap(owner, a.id, b.id);
    expect(broker.images.isPublic(b.id)).toBe(true);
    expect(broker.images.isPublic(a.id)).toBe(false);
  });
});

describe("taking an image out of every page", () => {
  it("removes it from fields and text, keeps links' words, and leaves a page that can be saved", () => {
    const a = image("a.jpg");
    const link = {
      type: "paragraph",
      content: [
        { type: "text", text: "See it", marks: [{ type: "link", attrs: { href: a.url } }] },
      ],
    };
    const quote = {
      type: "blockquote",
      content: [{ type: "image", attrs: { src: a.url, alt: "", mediaId: a.id } }],
    };
    const doc = broker.createDraft(owner, "posts", {
      title: "Live",
      slug: "live",
      cover: a.id,
      body: body(a, [link, quote]),
    });
    broker.publish(owner, doc.id);
    expect(broker.images.swap(owner, a.id, null)).toEqual({ changed: 1, live: 1, left: [] });
    const { data } = broker.get(owner, doc.id);
    expect(data.cover ?? null).toBeNull();
    expect(JSON.stringify(data)).not.toContain(a.id);
    expect(JSON.stringify(data)).toContain("See it");
    // The page before is still in its history.
    expect(broker.history.find(owner, doc.id).length).toBeGreaterThan(1);
  });

  it("handles old HTML, where it's only a picture", () => {
    const from = { id: "abc", url: "/media/abc/a.jpg", alt: "", caption: "" };
    const to = { id: "def", url: "/media/def/b.jpg", alt: "", caption: "" };
    const html =
      '<p>Hi <img class="x" src="https://example.com/media/abc/a.jpg" alt="y"> there</p>';
    expect(swapImage(html, from, null)).toBe("<p>Hi  there</p>");
    expect(swapImage(html, from, to)).toContain("https://example.com/media/def/b.jpg");
  });
});

describe("the trash, for images", () => {
  it("takes only what nothing uses, stops its address, and brings it back", () => {
    const a = image("a.jpg");
    broker.images.update(owner, a.id, { open: true });
    const doc = broker.createDraft(owner, "posts", { title: "P", slug: "p", cover: a.id });
    expect(() => broker.images.trash(owner, a.id)).toThrow(/still used in 1 place/);
    broker.images.swap(owner, a.id, null);
    expect(broker.images.isPublic(a.id)).toBe(true);
    broker.images.trash(owner, a.id);
    expect(broker.images.isPublic(a.id)).toBe(false);
    expect(broker.images.count(owner)).toBe(0);
    expect(broker.images.trashed(owner).map((m) => m.id)).toEqual([a.id]);
    broker.images.untrash(owner, a.id);
    expect(broker.images.count(owner)).toBe(1);
    expect(broker.get(owner, doc.id, { drafts: true }).data.cover ?? null).toBeNull();
  });

  it("deletes it after 30 days, unless a page shows it again", () => {
    const [a, b] = [image("a.jpg"), image("b.jpg")];
    const doc = broker.createDraft(owner, "posts", { title: "P", slug: "p", cover: b.id });
    broker.images.swap(owner, b.id, null);
    broker.images.trash(owner, a.id);
    broker.images.trash(owner, b.id);
    const [first] = broker.history.find(owner, doc.id).filter((v) => v.id === doc.versionId);
    broker.history.revert(owner, doc.id, first?.id ?? "");
    later(trashDays + 1);
    expect(broker.trash.prune()).toBe(1);
    expect(existsSync(join(dir, "media", a.id))).toBe(false);
    expect(existsSync(join(dir, "media", b.id))).toBe(true);
    expect(broker.images.find(owner).map((m) => m.id)).toEqual([b.id]);
  });

  it("lets an author delete their own and nobody else's, and adding it again brings it back", () => {
    const [own, other] = [image("own.jpg", author), image("other.jpg")];
    broker.images.trash(author, own.id);
    expect(() => broker.images.trash(author, other.id)).toThrow(/not allowed/);
    expect(broker.images.trashed(author).map((m) => m.id)).toEqual([own.id]);
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 200, 200]);
    const same = broker.images.create(owner, { bytes, filename: "s.jpg" });
    broker.images.trash(owner, same.id);
    expect(broker.images.create(owner, { bytes, filename: "s.jpg" })).toMatchObject({
      id: same.id,
      deletedAt: null,
    });
    broker.images.trash(owner, same.id);
    broker.images.purge(owner, [same.id]);
    expect(broker.images.get(owner, same.id)).toBeNull();
  });
});
