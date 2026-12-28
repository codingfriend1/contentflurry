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
    const m = broker.images.create(owner, {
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
    const file = broker.images.file(owner, m.id);
    expect(file.path.startsWith(join(mediaDir, m.id))).toBe(true);
    expect(readFileSync(file.path)).toEqual(Buffer.from(png));
  });

  it("gives the same item for the same bytes", () => {
    const a = broker.images.create(owner, { bytes: jpeg, filename: "a.jpg" });
    const b = broker.images.create(owner, { bytes: jpeg, filename: "b.jpg" });
    expect(b.id).toBe(a.id);
  });

  it("refuses SVG, HTML and oversized files", () => {
    expect(() => broker.images.create(owner, { bytes: svg, filename: "x.png" })).toThrow(
      /CF-MED001|not a supported image/,
    );
    expect(() =>
      broker.images.create(owner, { bytes: new TextEncoder().encode("<html>"), filename: "x.jpg" }),
    ).toThrow(/not a supported image/);
    const big = new Uint8Array(maxMediaBytes + 1);
    big.set(jpeg);
    expect(() => broker.images.create(owner, { bytes: big, filename: "big.jpg" })).toThrow(
      /over the 25 MB limit/,
    );
  });

  it("lets agents add and read images, and change neither the live site nor anyone's library", () => {
    const m = broker.images.create(agent, { bytes: png, filename: "a.png" });
    expect(broker.images.isPublic(m.id)).toBe(false);
    expect(() => broker.images.update(agent, m.id, { open: true })).toThrow(limited);
    expect(() => broker.images.trash(agent, m.id)).toThrow();
    expect(() => broker.images.swap(agent, m.id, null)).toThrow(/not allowed/);
    expect(broker.images.get(agent, m.id)?.id).toBe(m.id);
    expect(existsSync(join(mediaDir, m.id, "a.png"))).toBe(true);
  });

  it("keeps a PDF as it is, only where one is asked for, and never as a picture", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 notes");
    const add = (bytes: Uint8Array, filename: string) =>
      broker.images.create(owner, { bytes, filename, pdfs: true });
    expect(() => broker.images.create(owner, { bytes: pdf, filename: "a.pdf" })).toThrow(
      /not a supported image/,
    );
    const fake = new TextEncoder().encode("<html>%PDF-1.7");
    expect(() => add(fake, "fake.pdf")).toThrow(/isn't an image or a PDF/);
    const m = add(pdf, "My Notes.html");
    expect(m).toMatchObject({ mime: "application/pdf", filename: "my-notes.pdf" });
    expect(readFileSync(broker.images.file(owner, m.id).path)).toEqual(Buffer.from(pdf));

    const picture = broker.images.create(owner, { bytes: png, filename: "a.png" });
    const ids = (query: object) => broker.images.find(owner, { query }).map((one) => one.id);
    expect(ids({ kind: "pdf" })).toEqual([m.id]);
    expect(ids({ kind: "image" })).toEqual([picture.id]);
    expect(ids({ missingAlt: true })).toEqual([picture.id]);
    expect(() => broker.images.swap(owner, picture.id, m.id)).toThrow(/can't take this one's/);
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
    broker.redirects.save(owner, "/old/", "/older");
    broker.redirects.save(owner, "/older", "/new");
    expect(broker.paths.resolve(owner, "/old/")).toEqual({
      kind: "redirect",
      to: "/new",
      status: 301,
    });
    broker.redirects.save(owner, "/first", "/old/");
    expect(broker.paths.resolve(owner, "/first")).toEqual({
      kind: "redirect",
      to: "/new",
      status: 301,
    });
  });

  it("refuses redirects off the site or to themselves", () => {
    expect(() => broker.redirects.save(owner, "/a", "//evil.example")).toThrow(
      /paths on this site/,
    );
    expect(() => broker.redirects.save(owner, "/a", "https://evil.example")).toThrow(
      /paths on this site/,
    );
    expect(() => broker.redirects.save(owner, "/a", "/a")).toThrow(/point to itself/);
    broker.redirects.save(owner, "/b", "/c");
    expect(() => broker.redirects.save(owner, "/c", "/b")).toThrow(/point to itself/);
  });

  it("is for who manages redirects, which editors do and agents don't", () => {
    expect(() => broker.redirects.save(agent, "/a", "/b")).toThrow(limited);
    broker.redirects.save(editor, "/a", "/b");
  });

  it("tells the page cache that routes changed", () => {
    const seen: string[][] = [];
    broker.onPublicChange((tags) => seen.push(tags));
    broker.redirects.save(owner, "/a", "/b");
    expect(seen).toEqual([["routes"]]);
  });
});

describe("import map", () => {
  it("remembers what came from where", () => {
    broker.imports.record(owner, "wp:example.com", "post:1", "doc-1");
    broker.imports.record(owner, "wp:example.com", "post:1", "doc-2");
    expect(broker.imports.find(owner, "wp:example.com")).toEqual(new Map([["post:1", "doc-2"]]));
    expect(broker.imports.find(owner, "wp:other.com").size).toBe(0);
  });

  it("doesn't say where an image is kept to someone who may only add them", () => {
    const { id } = broker.images.create(owner, { bytes: png, filename: "soup.png" });
    broker.images.move(owner, [id], "Launch in May");
    const adds = broker.roles.create(owner, {
      name: "Adds images",
      permissions: [{ can: ["create"], tables: ["images"], whose: "any", if: true }],
    }).id;
    const ann: Principal = { id: "u-ann", kind: "user", name: "Ann", roles: [adds] };
    expect(broker.images.create(ann, { bytes: png, filename: "x.png" })).toMatchObject({
      id,
      folder: "",
    });
    expect(broker.images.create(owner, { bytes: png, filename: "x.png" }).folder).toBe(
      "Launch in May",
    );
  });

  it("keeps images in folders, and finds the ones no page shows", () => {
    const a = broker.images.create(owner, { bytes: png, filename: "soup.png" });
    const b = broker.images.create(owner, { bytes: jpeg, filename: "team.jpg" });
    expect(broker.images.move(owner, [a.id], "  Food  and drink ")).toBe("Food and drink");
    // The same folder, however it's typed.
    expect(broker.images.move(owner, [b.id], "food AND drink")).toBe("Food and drink");
    expect(broker.images.folders(owner)).toEqual([{ name: "Food and drink", count: 2 }]);
    broker.images.move(owner, [b.id], "");
    const names = (query: object) => broker.images.find(owner, { query }).map((m) => m.filename);
    expect(names({ folder: "Food and drink" })).toEqual(["soup.png"]);
    expect(names({ folder: "" })).toEqual(["team.jpg"]);
    expect(broker.images.renameFolder(owner, "Food and drink", "food and drink")).toBe(
      "food and drink",
    );
    expect(() => broker.images.renameFolder(owner, "food and drink", " ")).toThrow(/needs a name/);

    broker.createDraft(owner, "posts", { title: "Soup", slug: "soup", cover: a.id });
    expect(names({ unused: true })).toEqual(["team.jpg"]);

    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(broker.images.folders(viewer)).toHaveLength(2);
    expect(() => broker.images.move(viewer, [a.id], "Mine")).toThrow(/not allowed/);
    expect(() => broker.images.renameFolder(viewer, "food and drink", "Mine")).toThrow(
      /not allowed/,
    );
  });

  it("finds images by tags, which only the team sees", () => {
    const a = broker.images.create(owner, { bytes: png, filename: "soup.png" });
    const b = broker.images.create(owner, { bytes: jpeg, filename: "team.jpg" });
    broker.images.tag(owner, [a.id], { add: ["  Winter ", "winter", "Hot, food", ""] });
    // The same tag, however it's typed.
    broker.images.tag(owner, [a.id, b.id], { add: ["WINTER"] });
    expect(broker.images.get(owner, a.id)?.tags).toEqual(["Winter", "Hot food"]);
    expect(broker.images.tags(owner)).toEqual([
      { name: "Hot food", count: 1 },
      { name: "Winter", count: 2 },
    ]);
    const names = (query: object) => broker.images.find(owner, { query }).map((m) => m.filename);
    expect(names({ tag: "Hot food" })).toEqual(["soup.png"]);
    expect(broker.images.count(owner, { search: "wint" })).toBe(2);
    expect(broker.images.renameTag(owner, "Hot food", "winter")).toBe("Winter");
    expect(broker.images.get(owner, a.id)?.tags).toEqual(["Winter"]);
    expect(() => broker.images.renameTag(owner, "Winter", " , ")).toThrow(/needs a name/);
    expect(() =>
      broker.images.tag(owner, [a.id], { add: Array.from({ length: 30 }, (_, i) => `t${i}`) }),
    ).toThrow(/up to 30 tags/);
    broker.images.tag(owner, [a.id, b.id], { remove: ["Winter"] });
    expect(broker.images.tags(owner)).toEqual([]);

    broker.images.tag(owner, [a.id], { add: ["Secret launch"] });
    broker.images.update(owner, a.id, { open: true });
    const visitor: Principal = { id: "v", kind: "user", name: "Visitor", roles: ["visitor"] };
    expect(broker.images.get(visitor, a.id)?.tags).toEqual([]);
    expect(broker.images.count(visitor, { search: "secret" })).toBe(0);
    expect(broker.images.count(visitor, { query: { tag: "Secret launch" } })).toBe(
      broker.images.count(visitor),
    );
    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(() => broker.images.tag(viewer, [a.id], { add: ["Mine"] })).toThrow(/not allowed/);
  });

  it("lists, describes and finds where images are used", () => {
    const a = broker.images.create(owner, { bytes: png, filename: "sunrise.png" });
    const b = broker.images.create(owner, { bytes: jpeg, filename: "fifty%.jpg", alt: "A hill" });
    expect(broker.images.count(owner)).toBe(2);
    expect(broker.images.find(owner, { query: { missingAlt: true } }).map((m) => m.id)).toEqual([
      a.id,
    ]);
    expect(broker.images.find(owner, { search: "hill" }).map((m) => m.id)).toEqual([b.id]);
    expect(broker.images.count(owner, { search: "%" })).toBe(0);

    const described = broker.images.update(owner, a.id, {
      alt: "  Sun over water ",
      caption: "Morning",
    });
    expect(described).toMatchObject({ alt: "Sun over water", caption: "Morning" });
    expect(described.focus).toEqual({ x: 50, y: 50 });
    const moved = broker.images.update(owner, a.id, { focus: { x: 72.4, y: 0 } });
    expect(moved).toMatchObject({ alt: "Sun over water", focus: { x: 70, y: 0 } });
    for (const x of [-1, 101, Number.NaN])
      expect(() => broker.images.update(owner, a.id, { focus: { x, y: 0 } })).toThrow(
        /stays in view/,
      );
    expect(broker.images.count(owner, { query: { missingAlt: true } })).toBe(0);
    const viewer: Principal = { id: "u-v", kind: "user", name: "Viewer", roles: ["reviewer"] };
    expect(() => broker.images.update(viewer, a.id, { alt: "x" })).toThrow();

    const post = broker.createDraft(owner, "posts", {
      title: "Dawn",
      slug: "dawn",
      body: {
        type: "doc",
        content: [{ type: "image", attrs: { src: a.url, alt: "", mediaId: a.id } }],
      },
    });
    expect(broker.images.uses(owner, a.id)).toEqual([
      { id: post.id, type: "posts", title: "Dawn", live: false, opens: true },
    ]);
    broker.publish(owner, post.id);
    expect(broker.images.uses(owner, a.id)[0]?.live).toBe(true);
    expect(broker.images.uses(owner, b.id)).toEqual([]);
    const contributor: Principal = {
      id: "u-c",
      kind: "user",
      name: "Contributor",
      roles: ["writer"],
    };
    // Counted, so "not used" stays true, but without what it's called.
    const [hidden] = broker.images.uses(contributor, a.id);
    expect(hidden).toMatchObject({ opens: false, title: "A post you can't open" });
  });
});
