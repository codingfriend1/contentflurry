// Removes where a photo was taken from an image's metadata before it is stored (roadmap M4,
// design doc 08). Done without re-encoding, so the picture itself is untouched:
// - EXIF (JPEG, WebP, AVIF): the GPS entries and the values they point to are zeroed and the
//   GPS directory is emptied. Orientation and the other camera fields stay, so photos still
//   display the right way up.
// - XMP (JPEG, WebP, PNG, AVIF): removed, or blanked where removing would move other data. XMP
//   often repeats the GPS position and names the place.
// - IPTC in JPEG (Photoshop APP13): removed; it can name the city and country.
// - PNG text chunks and eXIf: removed (PNG has no orientation in common use).
// GIF is left as it is: it has no EXIF, and XMP in GIF is rare.

const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

/** Zeroes the GPS directory of the TIFF block that starts at `start`. Returns whether it found one. */
function clearGps(b: Uint8Array, start: number, end: number): boolean {
  if (start + 8 > end) return false;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  const big = b[start] === 0x4d && b[start + 1] === 0x4d;
  if (!little && !big) return false;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(start + 2) !== 42) return false;
  const inside = (at: number, size: number) => at >= start && at + size <= end;
  const ifd0 = start + u32(start + 4);
  if (!inside(ifd0, 2)) return false;
  const count = u16(ifd0);
  let cleared = false;
  let found = 0;
  for (let i = 0; i < count; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (!inside(entry, 12) || u16(entry) !== 0x8825) continue;
    const gps = start + u32(entry + 8);
    if (!inside(gps, 2)) continue;
    // There are about thirty kinds of GPS entry. More only means the file was made to keep us busy.
    const gpsCount = Math.min(u16(gps), 100);
    for (let j = 0; j < gpsCount; j++) {
      const e = gps + 2 + j * 12;
      if (!inside(e, 12)) break;
      const size = (typeSizes[u16(e + 2)] ?? 1) * u32(e + 4);
      if (size > 4) {
        const at = start + u32(e + 8);
        if (inside(at, size)) b.fill(0, at, at + Math.min(size, 65_536));
      }
      b.fill(0, e, e + 12);
    }
    view.setUint16(gps, 0, little);
    cleared = true;
    if (++found === maxBlocks) break;
  }
  return cleared;
}

/** Real files have one or two of each, and looking further costs time on a file made to waste it. */
const maxBlocks = 20;

const ascii = (b: Uint8Array, at: number, text: string) =>
  [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

function stripJpeg(input: Uint8Array): Uint8Array {
  const b = input.slice();
  const keep: [number, number][] = [[0, 2]];
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1] ?? 0;
    // Start of scan: the rest is image data.
    if (marker === 0xda) break;
    const length = ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0);
    const end = at + 2 + length;
    if (length < 2 || end > b.length) break;
    const data = at + 4;
    let drop = false;
    if (marker === 0xe1 && ascii(b, data, "Exif\0\0")) clearGps(b, data + 6, end);
    else if (marker === 0xe1 && ascii(b, data, "http://ns.adobe.com/")) drop = true;
    else if (marker === 0xed) drop = true;
    if (!drop) keep.push([at, end]);
    at = end;
  }
  keep.push([at, b.length]);
  return concat(b, keep);
}

function stripPng(b: Uint8Array): Uint8Array {
  const keep: [number, number][] = [[0, 8]];
  let at = 8;
  while (at + 12 <= b.length) {
    const length =
      (((b[at] ?? 0) << 24) |
        ((b[at + 1] ?? 0) << 16) |
        ((b[at + 2] ?? 0) << 8) |
        (b[at + 3] ?? 0)) >>>
      0;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    const end = at + 12 + length;
    if (end > b.length) break;
    if (!["eXIf", "tEXt", "iTXt", "zTXt"].includes(type)) keep.push([at, end]);
    at = end;
    if (type === "IEND") break;
  }
  if (at < b.length) keep.push([at, b.length]);
  return concat(b, keep);
}

function stripWebp(input: Uint8Array): Uint8Array {
  const b = input.slice();
  const view = new DataView(b.buffer);
  const keep: [number, number][] = [[0, 12]];
  let at = 12;
  let vp8x = -1;
  while (at + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    const end = Math.min(b.length, at + 8 + size + (size % 2));
    if (type === "VP8X") vp8x = at;
    if (type === "EXIF") {
      const tiff = ascii(b, at + 8, "Exif\0\0") ? at + 14 : at + 8;
      clearGps(b, tiff, at + 8 + size);
    }
    if (type !== "XMP ") keep.push([at, end]);
    else if (vp8x >= 0) b[vp8x + 8] = (b[vp8x + 8] ?? 0) & ~0x04;
    at = end;
  }
  const out = concat(b, keep);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

/** AVIF keeps metadata in items whose offsets other boxes refer to, so it is changed in place. */
function stripAvif(input: Uint8Array): Uint8Array {
  const b = Buffer.from(input);
  let at = b.indexOf("Exif\0\0");
  for (let i = 0; at >= 0 && i < maxBlocks; i++, at = b.indexOf("Exif\0\0", at + 6))
    clearGps(b, at + 6, b.length);
  const close = "</x:xmpmeta>";
  for (at = b.indexOf("<x:xmpmeta"); at >= 0; at = b.indexOf("<x:xmpmeta", at)) {
    const end = b.indexOf(close, at);
    // Cut off or not, what's there may still say where it was taken.
    b.fill(0x20, at, end < 0 ? b.length : end + close.length);
  }
  return new Uint8Array(b);
}

function concat(b: Uint8Array, ranges: [number, number][]): Uint8Array {
  const out = new Uint8Array(ranges.reduce((n, [s, e]) => n + (e - s), 0));
  let at = 0;
  for (const [s, e] of ranges) {
    out.set(b.subarray(s, e), at);
    at += e - s;
  }
  return out;
}

/** The image without location metadata. Returns the input unchanged for kinds it doesn't handle. */
export function stripLocation(bytes: Uint8Array, mime: string): Uint8Array {
  switch (mime) {
    case "image/jpeg":
      return stripJpeg(bytes);
    case "image/png":
      return stripPng(bytes);
    case "image/webp":
      return stripWebp(bytes);
    case "image/avif":
      return stripAvif(bytes);
    default:
      return bytes;
  }
}
