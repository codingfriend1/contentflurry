import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Broker, ContentService, type Media, openDatabase, type Principal } from "../src/index.ts";
import { picture } from "../src/services/media.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const visitor: Principal = { id: "system:public", kind: "system", name: "Visitor", roles: [] };
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const wide: Media = {
  id: "m1",
  filename: "lake.jpg",
  mime: "image/jpeg",
  size: 1000,
  width: 2000,
  height: 1000,
  alt: "A lake",
  caption: "",
  url: "/media/m1/lake.jpg",
  widths: [480, 960, 1600],
  srcset: "…",
  focus: { x: 50, y: 50 },
  folder: "",
  tags: [],
  open: false,
  createdAt: "2026-12-01",
  deletedAt: null,
};

describe("content.media", () => {
  it("gives the smallest copy at least as wide as asked, and never makes one", () => {
    expect(picture(wide, 800)).toMatchObject({
      url: "/media/m1/w960.webp",
      width: 960,
      height: 480,
      mime: "image/webp",
    });
    expect(picture(wide, 1700)).toMatchObject({ url: "/media/m1/lake.jpg", width: 2000 });
    expect(picture(wide)).toMatchObject({ url: "/media/m1/lake.jpg", alt: "A lake" });
  });

  it("finds pictures, and brings a post's cover in place of its id", async () => {
    const broker = new Broker({
      db: openDatabase(":memory:"),
      confirmChanges: false,
      mediaDir: mkdtempSync(join(tmpdir(), "cf-media-content-")),
    });
    const { id } = broker.images.create(owner, { bytes: png, filename: "lake.png", alt: "A lake" });
    const content = new ContentService(broker, owner, {}).client();
    expect((await content.media.find()).map((m) => m.alt)).toEqual(["A lake"]);
    expect(await content.media.find().count()).toBe(1);
    expect(await content.media.get(id, { size: "medium" })).toMatchObject({ id, alt: "A lake" });
    await expect(content.media.find({ size: "huge" } as never)).rejects.toThrow("`size` is");
    await expect(content.media.find({ limit: "all" } as never)).rejects.toThrow(
      "`limit` isn't a whole number",
    );
    const post = await content.posts?.create({ title: "Swim", slug: "swim", cover: id });
    await content.posts?.publish(post?.id ?? "");
    const [found] = (await content.posts?.find({ with: { cover: { size: 300 } } })) ?? [];
    expect(found?.cover).toMatchObject({ id, url: `/media/${id}/lake.png`, alt: "A lake" });
    // On a live page, so a visitor sees it too.
    const seen = new ContentService(broker, visitor, {}).client();
    expect(await seen.media.get(id)).toMatchObject({ id });
  });
});
