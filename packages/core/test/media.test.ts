import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, maxMediaBytes, openDatabase, type Principal, sniffImage } from "../src/index.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", roles: ["owner"] };
const agent: Principal = { id: "a-claude", kind: "agent", name: "Claude", roles: ["claude"] };
const editor: Principal = { id: "u-ed", kind: "user", name: "Editor", roles: ["editor"] };

// Smallest valid headers are enough: the broker identifies images by their first bytes.
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const svg = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

const limited = expect.objectContaining({ code: "CF-AUTH011" });
let broker: Broker;
let mediaDir: string;
beforeEach(() => {
  mediaDir = mkdtempSync(join(tmpdir(), "cf-media-"));
  broker = new Broker({ db: openDatabase(":memory:"), mediaDir });
});

describe("media", () => {
  it("stores an image under a safe name with the right extension", () => {
    const m = broker.addMedia(owner, {
      bytes: png,
      filename: "../../My Photo!.JPG",
      alt: "A photo",
      width: 10,
      height: 5,
    });
    expect(m.mime).toBe("image/png");
    expect(m.filename).toBe("my-photo.png");
    expect(m.url).toBe(`/media/${m.id}/my-photo.png`);
    expect(m).toMatchObject({ alt: "A photo", width: 10, height: 5, size: png.byteLength });
    const file = broker.mediaFile(owner, m.id);
    expect(file.path.startsWith(join(mediaDir, m.id))).toBe(true);
    expect(readFileSync(file.path)).toEqual(Buffer.from(png));
  });

  it("gives the same item for the same bytes", () => {
    const a = broker.addMedia(owner, { bytes: jpeg, filename: "a.jpg" });
    const b = broker.addMedia(owner, { bytes: jpeg, filename: "b.jpg" });
    expect(b.id).toBe(a.id);
  });

  it("refuses SVG, HTML and oversized files", () => {
    expect(() => broker.addMedia(owner, { bytes: svg, filename: "x.png" })).toThrow(
      /CF-MED001|not a supported image/,
    );
    expect(() =>
      broker.addMedia(owner, { bytes: new TextEncoder().encode("<html>"), filename: "x.jpg" }),
    ).toThrow(/not a supported image/);
    const big = new Uint8Array(maxMediaBytes + 1);
    big.set(jpeg);
    expect(() => broker.addMedia(owner, { bytes: big, filename: "big.jpg" })).toThrow(
      /over the 25 MB limit/,
    );
  });

  it("lets agents add and read images, and change neither the live site nor anyone's library", () => {
    const m = broker.addMedia(agent, { bytes: png, filename: "a.png" });
    expect(broker.mediaIsPublic(m.id)).toBe(false);
    expect(() => broker.updateMedia(agent, m.id, { open: true })).toThrow(limited);
    expect(() => broker.trashMedia(agent, m.id)).toThrow();
    expect(() => broker.swapMedia(agent, m.id, null)).toThrow(/not allowed/);
    expect(broker.media(agent, m.id).id).toBe(m.id);
    expect(existsSync(join(mediaDir, m.id, "a.png"))).toBe(true);
  });

  it("identifies image types by their bytes", () => {
    expect(sniffImage(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe("image/gif");
    expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("\0\0\0\x1cftypavif"))).toBe("image/avif");
    expect(sniffImage(svg)).toBeNull();
  });
});

describe("redirects", () => {
  it("redirects old addresses in one hop", () => {
    broker.setRedirect(owner, "/old/", "/older");
    broker.setRedirect(owner, "/older", "/new");
    expect(broker.resolvePath(owner, "/old/")).toEqual({
      kind: "redirect",
      to: "/new",
      status: 301,
    });
    broker.setRedirect(owner, "/first", "/old/");
    expect(broker.resolvePath(owner, "/first")).toEqual({
      kind: "redirect",
      to: "/new",
      status: 301,
    });
  });

  it("refuses redirects off the site or to themselves", () => {
    expect(() => broker.setRedirect(owner, "/a", "//evil.example")).toThrow(/paths on this site/);
    expect(() => broker.setRedirect(owner, "/a", "https://evil.example")).toThrow(
      /paths on this site/,
    );
    expect(() => broker.setRedirect(owner, "/a", "/a")).toThrow(/point to itself/);
    broker.setRedirect(owner, "/b", "/c");
    expect(() => broker.setRedirect(owner, "/c", "/b")).toThrow(/point to itself/);
  });

  it("is for who manages redirects, which editors do and agents don't", () => {
    expect(() => broker.setRedirect(agent, "/a", "/b")).toThrow(limited);
    broker.setRedirect(editor, "/a", "/b");
  });

  it("tells the page cache that routes changed", () => {
    const seen: string[][] = [];
    broker.onPublicChange((tags) => seen.push(tags));
    broker.setRedirect(owner, "/a", "/b");
    expect(seen).toEqual([["routes"]]);
  });
});

describe("import map", () => {
  it("remembers what came from where", () => {
    broker.recordImport(owner, "wp:example.com", "post:1", "doc-1");
    broker.recordImport(owner, "wp:example.com", "post:1", "doc-2");
    expect(broker.imported(owner, "wp:example.com")).toEqual(new Map([["post:1", "doc-2"]]));
    expect(broker.imported(owner, "wp:other.com").size).toBe(0);
  });

  it("doesn't say where an image is kept to someone who may only add them", () => {
    const { id } = broker.addMedia(owner, { bytes: png, filename: "soup.png" });
    broker.moveMedia(owner, [id], "Launch in May");
    const adds = broker.roles.create(owner, {
      name: "Adds images",
      permissions: [{ can: ["create"], tables: ["images"], whose: "any", if: true }],
    }).id;
    const ann: Principal = { id: "u-ann", kind: "user", name: "Ann", roles: [adds] };
    expect(broker.addMedia(ann, { bytes: png, filename: "x.png" })).toMatchObject({
      id,
      folder: "",
    });
    expect(broker.addMedia(owner, { bytes: png, filename: "x.png" }).folder).toBe("Launch in May");
  });

  it("keeps images in folders, and finds the ones no page shows", () => {
    const a = broker.addMedia(owner, { bytes: png, filename: "soup.png" });
    const b = broker.addMedia(owner, { bytes: jpeg, filename: "team.jpg" });
    expect(broker.moveMedia(owner, [a.id], "  Food  and drink ")).toBe("Food and drink");
    // The same folder, however it's typed.
    expect(broker.moveMedia(owner, [b.id], "food AND drink")).toBe("Food and drink");
    expect(broker.mediaFolders(owner)).toEqual([{ name: "Food and drink", count: 2 }]);
    broker.moveMedia(owner, [b.id], "");
    const names = (options: object) =>
      broker.listMedia(owner, options).items.map((m) => m.filename);
    expect(names({ folder: "Food and drink" })).toEqual(["soup.png"]);
    expect(names({ folder: "" })).toEqual(["team.jpg"]);
    expect(broker.renameMediaFolder(owner, "Food and drink", "food and drink")).toBe(
      "food and drink",
    );
    expect(() => broker.renameMediaFolder(owner, "food and drink", " ")).toThrow(/needs a name/);

    broker.createDraft(owner, "posts", { title: "Soup", slug: "soup", cover: a.id });
    expect(names({ unused: true })).toEqual(["team.jpg"]);

    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(broker.mediaFolders(viewer)).toHaveLength(2);
    expect(() => broker.moveMedia(viewer, [a.id], "Mine")).toThrow(/not allowed/);
    expect(() => broker.renameMediaFolder(viewer, "food and drink", "Mine")).toThrow(/not allowed/);
  });

  it("finds images by tags, which only the team sees", () => {
    const a = broker.addMedia(owner, { bytes: png, filename: "soup.png" });
    const b = broker.addMedia(owner, { bytes: jpeg, filename: "team.jpg" });
    broker.tagMedia(owner, [a.id], { add: ["  Winter ", "winter", "Hot, food", ""] });
    // The same tag, however it's typed.
    broker.tagMedia(owner, [a.id, b.id], { add: ["WINTER"] });
    expect(broker.media(owner, a.id).tags).toEqual(["Winter", "Hot food"]);
    expect(broker.mediaTags(owner)).toEqual([
      { name: "Hot food", count: 1 },
      { name: "Winter", count: 2 },
    ]);
    const names = (options: object) =>
      broker.listMedia(owner, options).items.map((m) => m.filename);
    expect(names({ tag: "Hot food" })).toEqual(["soup.png"]);
    expect(names({ search: "wint" }).sort()).toEqual(["soup.png", "team.jpg"]);
    expect(broker.renameMediaTag(owner, "Hot food", "winter")).toBe("Winter");
    expect(broker.media(owner, a.id).tags).toEqual(["Winter"]);
    expect(() => broker.renameMediaTag(owner, "Winter", " , ")).toThrow(/needs a name/);
    expect(() =>
      broker.tagMedia(owner, [a.id], { add: Array.from({ length: 30 }, (_, i) => `t${i}`) }),
    ).toThrow(/up to 30 tags/);
    broker.tagMedia(owner, [a.id, b.id], { remove: ["Winter"] });
    expect(broker.mediaTags(owner)).toEqual([]);

    broker.tagMedia(owner, [a.id], { add: ["Secret launch"] });
    broker.updateMedia(owner, a.id, { open: true });
    const visitor: Principal = { id: "v", kind: "user", name: "Visitor", roles: ["visitor"] };
    expect(broker.media(visitor, a.id).tags).toEqual([]);
    expect(broker.listMedia(visitor, { search: "secret" }).total).toBe(0);
    expect(broker.listMedia(visitor, { tag: "Secret launch" }).total).toBe(
      broker.listMedia(visitor).total,
    );
    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(() => broker.tagMedia(viewer, [a.id], { add: ["Mine"] })).toThrow(/not allowed/);
  });

  it("lists, describes and finds where images are used", () => {
    const a = broker.addMedia(owner, { bytes: png, filename: "sunrise.png" });
    const b = broker.addMedia(owner, { bytes: jpeg, filename: "fifty%.jpg", alt: "A hill" });
    expect(broker.listMedia(owner).total).toBe(2);
    expect(broker.listMedia(owner, { missingAlt: true }).items.map((m) => m.id)).toEqual([a.id]);
    expect(broker.listMedia(owner, { search: "hill" }).items.map((m) => m.id)).toEqual([b.id]);
    expect(broker.listMedia(owner, { search: "%" }).total).toBe(0);

    const described = broker.updateMedia(owner, a.id, {
      alt: "  Sun over water ",
      caption: "Morning",
    });
    expect(described).toMatchObject({ alt: "Sun over water", caption: "Morning" });
    expect(described.focus).toEqual({ x: 50, y: 50 });
    const moved = broker.updateMedia(owner, a.id, { focus: { x: 72.4, y: 0 } });
    expect(moved).toMatchObject({ alt: "Sun over water", focus: { x: 70, y: 0 } });
    for (const x of [-1, 101, Number.NaN])
      expect(() => broker.updateMedia(owner, a.id, { focus: { x, y: 0 } })).toThrow(
        /stays in view/,
      );
    expect(broker.listMedia(owner, { missingAlt: true }).total).toBe(0);
    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(() => broker.updateMedia(viewer, a.id, { alt: "x" })).toThrow();

    const post = broker.createDraft(owner, "posts", {
      title: "Dawn",
      slug: "dawn",
      body: {
        type: "doc",
        content: [{ type: "image", attrs: { src: a.url, alt: "", mediaId: a.id } }],
      },
    });
    expect(broker.mediaUsage(owner, a.id)).toEqual([
      { id: post.id, type: "posts", title: "Dawn", live: false, opens: true },
    ]);
    broker.publish(owner, post.id);
    expect(broker.mediaUsage(owner, a.id)[0]?.live).toBe(true);
    expect(broker.mediaUsage(owner, b.id)).toEqual([]);
    const contributor: Principal = {
      id: "u-c",
      kind: "user",
      name: "Contributor",
      roles: ["writer"],
    };
    // Counted, so "not used" stays true, but without what it's called.
    const [hidden] = broker.mediaUsage(contributor, a.id);
    expect(hidden).toMatchObject({ opens: false, title: "A post you can't open" });
  });
});
