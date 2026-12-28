import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSizes } from "@contentflurry/images";
import { describe, expect, it } from "vitest";
import {
  Broker,
  fillMediaSizes,
  imageWorker,
  makeMediaSizes,
  openDatabase,
  type Principal,
  sniffImage,
} from "../src/index.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", roles: ["owner"] };

/** A real 1200×300 PNG, made with the same codecs. */
async function photo(shade = 120): Promise<Uint8Array> {
  const { default: encode, init } = await import("@jsquash/png/encode.js");
  const { createRequire } = await import("node:module");
  const { dirname } = await import("node:path");
  const dir = dirname(createRequire(import.meta.url).resolve("@jsquash/png/package.json"));
  await init(new WebAssembly.Module(readFileSync(join(dir, "codec/pkg/squoosh_png_bg.wasm"))));
  const width = 1200;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i / 4) % 256;
    data[i + 1] = shade;
    data[i + 2] = 200;
    data[i + 3] = 255;
  }
  return new Uint8Array(await encode({ data, width, height, colorSpace: "srgb" } as ImageData));
}

describe("resized images", () => {
  it("makes WebP copies only at widths smaller than the original", async () => {
    const made = await makeSizes(await photo(), "image/png");
    expect([made.width, made.height]).toEqual([1200, 300]);
    expect(made.sizes.map((s) => s.width)).toEqual([160, 320, 480, 720, 960]);
    for (const s of made.sizes) expect(sniffImage(s.bytes)).toBe("image/webp");
  });

  it("stores the copies, offers them as a srcset, and fills older images", async () => {
    const mediaDir = mkdtempSync(join(tmpdir(), "cf-sizes-"));
    const broker = new Broker({ db: openDatabase(":memory:"), mediaDir });
    const added = broker.images.create(owner, { bytes: await photo(), filename: "wide.png" });
    expect(added.srcset).toBe("");

    const m = await makeMediaSizes(broker, added);
    expect(m.widths).toEqual([160, 320, 480, 720, 960]);
    expect([m.width, m.height]).toEqual([1200, 300]);
    expect(m.srcset).toBe(
      `${[160, 320, 480, 720, 960].map((w) => `/media/${m.id}/w${w}.webp ${w}w`).join(", ")}, /media/${m.id}/wide.png 1200w`,
    );
    expect(existsSync(broker.images.sizeFile(imageWorker, m.id, 480) ?? "")).toBe(true);
    expect(broker.images.sizeFile(imageWorker, m.id, 1600)).toBeNull();

    // Images that can't be resized are recorded too, so they aren't tried again.
    const broken = broker.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]),
      filename: "broken.jpg",
    });
    expect(await fillMediaSizes(broker)).toBe(1);
    expect(broker.images.get(owner, broken.id)?.widths).toEqual([]);
    expect(await fillMediaSizes(broker)).toBe(0);

    // An image made when there were fewer widths gets the others once.
    const older = await makeMediaSizes(
      broker,
      broker.images.create(owner, { bytes: await photo(40), filename: "old.png" }),
    );
    broker.images.setSizes(imageWorker, older.id, { width: 1200, height: 300, sizes: [] });
    // As stored before 160, 320 and 720 were made.
    (broker as unknown as { db: ReturnType<typeof openDatabase> }).db.media
      .find({ id: older.id })
      .set({ variants: [480, 960] });
    expect(await fillMediaSizes(broker)).toBe(1);
    expect(broker.images.get(owner, older.id)?.widths).toEqual([160, 320, 480, 720, 960]);
    expect(await fillMediaSizes(broker)).toBe(0);
  });

  it("makes them in a thread of its own, so the site answers meanwhile, and stops when the site closes", async () => {
    const mediaDir = mkdtempSync(join(tmpdir(), "cf-sizes-"));
    const broker = new Broker({ db: openDatabase(":memory:"), mediaDir });
    const added = broker.images.create(owner, { bytes: await photo(), filename: "wide.png" });
    const order: string[] = [];
    const making = makeMediaSizes(broker, added).then(() => order.push("made"));
    await new Promise((resolve) => setTimeout(resolve, 1));
    order.push("answered");
    await making;
    expect(order).toEqual(["answered", "made"]);

    const other = broker.images.create(owner, { bytes: await photo(60), filename: "other.png" });
    const stop = new AbortController();
    const filling = fillMediaSizes(broker, stop.signal);
    stop.abort();
    await filling;
    // Nothing is written after that, not even that it couldn't be done.
    expect(broker.images.get(owner, other.id)?.widths).toEqual([]);
    expect(broker.images.withoutSizes(imageWorker, 5).map((m) => m.id)).toEqual([other.id]);
  });

  it("can't be used to change content", () => {
    const broker = new Broker({ db: openDatabase(":memory:") });
    expect(() => broker.createDraft(imageWorker, "posts", { title: "x", slug: "x" })).toThrow();
  });
});
