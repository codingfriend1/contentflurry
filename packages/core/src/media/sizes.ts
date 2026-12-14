import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// Resized copies of uploaded images, so pages send phones a small file instead of the original.
// jSquash runs the codecs as WebAssembly: no native modules to build, nothing outside the process.

/** Widths made for each image, smallest first. Only widths smaller than the original are made. */
export const imageWidths = [480, 960, 1600] as const;

/** The file name of a resized copy. */
export const sizedName = (width: number) => `w${width}.webp`;

const require = createRequire(import.meta.url);
const pkg = (name: string) => dirname(require.resolve(`@jsquash/${name}/package.json`));
const wasm = (name: string, file: string) => readFileSync(join(pkg(name), file));

// Node has no ImageData; the codecs only need its shape.
if (!("ImageData" in globalThis)) {
  (globalThis as Record<string, unknown>).ImageData = class ImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    colorSpace = "srgb";
    constructor(data: Uint8ClampedArray, width: number, height?: number) {
      this.data = data;
      this.width = width;
      this.height = height ?? data.length / 4 / width;
    }
  };
}

type Codecs = {
  decode: Record<string, (bytes: ArrayBuffer) => Promise<ImageData>>;
  resize: (img: ImageData, size: { width: number; height: number }) => Promise<ImageData>;
  encode: (img: ImageData, options: { quality: number }) => Promise<ArrayBuffer>;
};
let loaded: Promise<Codecs> | undefined;

function codecs(): Promise<Codecs> {
  loaded ??= (async () => {
    const [jpeg, png, webpDec, webpEnc, resize] = await Promise.all([
      import("@jsquash/jpeg/decode.js"),
      import("@jsquash/png/decode.js"),
      import("@jsquash/webp/decode.js"),
      import("@jsquash/webp/encode.js"),
      import("@jsquash/resize"),
    ]);
    await Promise.all([
      jpeg.init({ wasmBinary: wasm("jpeg", "codec/dec/mozjpeg_dec.wasm") }),
      png.init(new WebAssembly.Module(wasm("png", "codec/pkg/squoosh_png_bg.wasm"))),
      webpDec.init({ wasmBinary: wasm("webp", "codec/dec/webp_dec.wasm") }),
      webpEnc.init({ wasmBinary: wasm("webp", "codec/enc/webp_enc.wasm") }),
      resize.initResize(
        new WebAssembly.Module(wasm("resize", "lib/resize/pkg/squoosh_resize_bg.wasm")),
      ),
    ]);
    return {
      decode: {
        "image/jpeg": (b) => jpeg.default(b),
        "image/png": (b) => png.decode(b) as Promise<ImageData>,
        "image/webp": (b) => webpDec.default(b) as Promise<ImageData>,
      },
      resize: (img, size) => resize.default(img, size),
      encode: (img, options) => webpEnc.default(img, options),
    };
  })();
  return loaded;
}

/** Whether resized copies can be made for this kind of image (not GIF or SVG). */
export const canResize = (mime: string) => ["image/jpeg", "image/png", "image/webp"].includes(mime);

/**
 * Makes WebP copies of an image at each width in `imageWidths` that is smaller than the original.
 * Returns the original's size too, which uploads don't always know.
 */
export async function makeSizes(
  bytes: Uint8Array,
  mime: string,
): Promise<{ width: number; height: number; sizes: { width: number; bytes: Uint8Array }[] }> {
  const c = await codecs();
  const decode = c.decode[mime];
  if (!decode) return { width: 0, height: 0, sizes: [] };
  const copy = bytes.slice().buffer;
  const img = await decode(copy);
  const sizes: { width: number; bytes: Uint8Array }[] = [];
  for (const width of imageWidths) {
    if (width >= img.width) break;
    const height = Math.max(1, Math.round((img.height * width) / img.width));
    const small = await c.resize(img, { width, height });
    sizes.push({ width, bytes: new Uint8Array(await c.encode(small, { quality: 78 })) });
  }
  return { width: img.width, height: img.height, sizes };
}
