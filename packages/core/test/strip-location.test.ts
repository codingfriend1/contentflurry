import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";
import { imageSize, makeSizes } from "../src/media/sizes.ts";
import { stripLocation } from "../src/media/strip-location.ts";

const owner: Principal = { id: "u-owner", kind: "user", name: "Owner", role: "owner" };
const require = createRequire(import.meta.url);
const wasm = (name: string, file: string) =>
  readFileSync(join(dirname(require.resolve(`@jsquash/${name}/package.json`)), file));

// A made-up position: its bytes are easy to look for afterwards.
const marker = [0xab, 0xcd, 0xef, 0x01];
const has = (b: Uint8Array, bytes: number[]) =>
  b.some((_, i) => bytes.every((x, j) => b[i + j] === x));
const hasText = (b: Uint8Array, text: string) => Buffer.from(b).includes(text);

/** A little-endian TIFF block: orientation 6, and a GPS directory with a latitude. */
function tiff(): Uint8Array {
  const b = new Uint8Array(100);
  const v = new DataView(b.buffer);
  b.set([0x49, 0x49, 42, 0], 0);
  v.setUint32(4, 8, true);
  v.setUint16(8, 2, true); // IFD0: two entries
  v.setUint16(10, 0x0112, true); // Orientation
  v.setUint16(12, 3, true);
  v.setUint32(14, 1, true);
  v.setUint16(18, 6, true);
  v.setUint16(22, 0x8825, true); // GPS directory
  v.setUint16(24, 4, true);
  v.setUint32(26, 1, true);
  v.setUint32(30, 38, true);
  v.setUint16(38, 2, true); // GPS: two entries
  v.setUint16(40, 1, true); // latitude ref "N"
  v.setUint16(42, 2, true);
  v.setUint32(44, 2, true);
  b.set([0x4e, 0], 48);
  v.setUint16(52, 2, true); // latitude, three rationals at 70
  v.setUint16(54, 5, true);
  v.setUint32(56, 3, true);
  v.setUint32(60, 70, true);
  for (let i = 0; i < 6; i++) b.set(marker, 70 + i * 4);
  return b;
}
const exif = () => Uint8Array.from([...Buffer.from("Exif\0\0"), ...tiff()]);
const xmp =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><exif:GPSLatitude>51,30.1N</exif:GPSLatitude></x:xmpmeta>';
const orientation = [0x12, 0x01, 0x03, 0x00, 0x01, 0, 0, 0, 0x06, 0];

let image: ImageData;
let jpegEncode: (img: ImageData) => Promise<ArrayBuffer>;
let pngEncode: (img: ImageData) => Promise<ArrayBuffer>;
let webpEncode: (img: ImageData) => Promise<ArrayBuffer>;
beforeAll(async () => {
  const [jpeg, png, webp] = await Promise.all([
    import("@jsquash/jpeg/encode.js"),
    import("@jsquash/png"),
    import("@jsquash/webp/encode.js"),
  ]);
  await jpeg.init({ wasmBinary: wasm("jpeg", "codec/enc/mozjpeg_enc.wasm") });
  await webp.init({ wasmBinary: wasm("webp", "codec/enc/webp_enc.wasm") });
  const pngInit = await import("@jsquash/png/encode.js");
  await pngInit.init(new WebAssembly.Module(wasm("png", "codec/pkg/squoosh_png_bg.wasm")));
  jpegEncode = (img) => jpeg.default(img);
  pngEncode = (img) => png.encode(img);
  webpEncode = (img) => webp.default(img);
  const data = new Uint8ClampedArray(40 * 20 * 4).map((_, i) =>
    i % 4 === 3 ? 255 : (i * 7) % 255,
  );
  image = new ImageData(data, 40, 20);
});

function jpegWithMetadata(plain: Uint8Array): Uint8Array {
  const segment = (marker: number, payload: Uint8Array) =>
    Uint8Array.from([
      0xff,
      marker,
      (payload.length + 2) >> 8,
      (payload.length + 2) & 255,
      ...payload,
    ]);
  return Uint8Array.from([
    ...plain.subarray(0, 2),
    ...segment(0xe1, exif()),
    ...segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${xmp}`)),
    ...segment(0xed, Buffer.from("Photoshop 3.0\0city=Springfield")),
    ...plain.subarray(2),
  ]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(Buffer.from(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function webpWithMetadata(plain: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(8 + data.length + (data.length % 2));
    out.set(Buffer.from(type), 0);
    new DataView(out.buffer).setUint32(4, data.length, true);
    out.set(data, 8);
    return out;
  };
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x08 | 0x04; // EXIF and XMP present
  const w = image.width - 1;
  const h = image.height - 1;
  vp8x.set([w & 255, (w >> 8) & 255, w >> 16, h & 255, (h >> 8) & 255, h >> 16], 4);
  const body = [
    ...Buffer.from("WEBP"),
    ...chunk("VP8X", vp8x),
    ...plain.subarray(12),
    ...chunk("EXIF", exif()),
    ...chunk("XMP ", Buffer.from(xmp)),
  ];
  const out = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...body]);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

describe("removing photo locations", () => {
  it("removes the GPS position, XMP and IPTC from a JPEG and keeps it readable and upright", async () => {
    const input = jpegWithMetadata(new Uint8Array(await jpegEncode(image)));
    expect(has(input, marker)).toBe(true);
    const out = stripLocation(input, "image/jpeg");
    expect(has(out, marker)).toBe(false);
    expect(hasText(out, "GPSLatitude")).toBe(false);
    expect(hasText(out, "Springfield")).toBe(false);
    expect(has(out, orientation)).toBe(true);
    expect((await makeSizes(out, "image/jpeg")).width).toBe(40);
  });

  it("removes eXIf and text chunks from a PNG and keeps it readable", async () => {
    const plain = new Uint8Array(await pngEncode(image));
    const iend = plain.length - 12;
    const input = Uint8Array.from([
      ...plain.subarray(0, iend),
      ...pngChunk("eXIf", tiff()),
      ...pngChunk("iTXt", Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${xmp}`)),
      ...plain.subarray(iend),
    ]);
    const out = stripLocation(input, "image/png");
    expect(has(out, marker)).toBe(false);
    expect(hasText(out, "GPSLatitude")).toBe(false);
    expect((await makeSizes(out, "image/png")).width).toBe(40);
  });

  it("clears the GPS position and removes XMP from a WebP and keeps it readable", async () => {
    const input = webpWithMetadata(new Uint8Array(await webpEncode(image)));
    expect((await makeSizes(input, "image/webp")).width).toBe(40);
    const out = stripLocation(input, "image/webp");
    expect(has(out, marker)).toBe(false);
    expect(hasText(out, "GPSLatitude")).toBe(false);
    expect(has(out, orientation)).toBe(true);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect((await makeSizes(out, "image/webp")).width).toBe(40);
  });

  it("clears the GPS position and XMP in an AVIF without moving anything", () => {
    const input = Uint8Array.from([
      0,
      0,
      0,
      0x18,
      ...Buffer.from("ftypavif"),
      ...new Array(12).fill(0),
      ...exif(),
      ...Buffer.from(xmp),
    ]);
    const out = stripLocation(input, "image/avif");
    expect(out.length).toBe(input.length);
    expect(has(out, marker)).toBe(false);
    expect(hasText(out, "GPSLatitude")).toBe(false);
  });

  it("leaves images without metadata as they are", async () => {
    const plain = new Uint8Array(await jpegEncode(image));
    expect(Buffer.compare(stripLocation(plain, "image/jpeg"), plain)).toBe(0);
  });

  it("removes the location before an upload is stored, and from images stored earlier", async () => {
    const mediaDir = mkdtempSync(join(tmpdir(), "cf-strip-"));
    const broker = new Broker({ db: openDatabase(":memory:"), mediaDir });
    const photo = jpegWithMetadata(new Uint8Array(await jpegEncode(image)));
    const m = broker.addMedia(owner, { bytes: photo, filename: "trip.jpg" });
    const stored = readFileSync(broker.mediaFile(owner, m.id).path);
    expect(has(stored, marker)).toBe(false);
    expect(m.size).toBe(stored.byteLength);
    // Nothing left to clean for an image stored after this change.
    expect(broker.stripStoredLocations(owner)).toBe(0);

    // An image stored before uploads did this: put the original back and mark it unchecked.
    writeFileSync(broker.mediaFile(owner, m.id).path, photo);
    (broker as unknown as { db: { exec(sql: string): void } }).db.exec(
      "UPDATE media SET location_checked = 0",
    );
    expect(broker.stripStoredLocations(owner)).toBe(1);
    expect(has(readFileSync(broker.mediaFile(owner, m.id).path), marker)).toBe(false);
    expect(broker.stripStoredLocations(owner)).toBe(0);
  });
});

describe("files made to keep the server busy", () => {
  it("are done quickly, whatever they claim to hold", () => {
    // One directory with as many position directories as fit, each claiming as many entries as it can.
    const b = Buffer.alloc(2_000_000);
    b.write("Exif\0\0II*\0", 0, "latin1");
    b.writeUInt32LE(8, 10);
    b.writeUInt16LE(65_535, 14);
    for (let i = 0; i < 65_535; i++) {
      b.writeUInt16LE(0x8825, 16 + i * 12);
      b.writeUInt32LE(800_000, 24 + i * 12);
    }
    b.writeUInt16LE(65_535, 6 + 800_000);
    for (let at = 808_008; at + 12 < b.length; at += 12) b.writeUInt32LE(1_000_000, at + 4);
    const webp = Buffer.alloc(20);
    webp.write("RIFF\0\0\0\0WEBPEXIF", 0, "latin1");
    webp.writeUInt32LE(b.length, 16);
    // Openings without an end, which used to be searched for once each.
    const avif = Buffer.from("<x:xmpmeta ".repeat(200_000));
    const started = performance.now();
    stripLocation(new Uint8Array(Buffer.concat([webp, b])), "image/webp");
    stripLocation(new Uint8Array(b), "image/avif");
    expect(hasText(stripLocation(new Uint8Array(avif), "image/avif"), "xmpmeta")).toBe(false);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("aren't unpacked when they say they're enormous", async () => {
    const png = new Uint8Array(await pngEncode(image));
    new DataView(png.buffer).setUint32(16, 50_000);
    new DataView(png.buffer).setUint32(20, 50_000);
    expect(await makeSizes(png, "image/png")).toEqual({ width: 50_000, height: 50_000, sizes: [] });
  });

  it("the size is read from every kind of header", async () => {
    const size = { width: image.width, height: image.height };
    expect(imageSize(new Uint8Array(await pngEncode(image)), "image/png")).toEqual(size);
    expect(imageSize(new Uint8Array(await jpegEncode(image)), "image/jpeg")).toEqual(size);
    expect(imageSize(new Uint8Array(await webpEncode(image)), "image/webp")).toEqual(size);
    const { default: encode } = await import("@jsquash/webp/encode.js");
    const lossless = new Uint8Array(await encode(image, { lossless: 1 }));
    expect(Buffer.from(lossless).toString("latin1", 12, 16)).toBe("VP8L");
    expect(imageSize(lossless, "image/webp")).toEqual(size);
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg")).toBeNull();
  });
});
