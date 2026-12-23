import { expect, it } from "vitest";
import { canResize, imageSize, imageWidths, sizedName } from "../src/index.ts";

it("names each size, and resizes only what it can", () => {
  expect(imageWidths[0]).toBe(160);
  expect(sizedName(720)).toBe("w720.webp");
  expect(canResize("image/png")).toBe(true);
  expect(canResize("image/gif")).toBe(false);
  expect(canResize("image/svg+xml")).toBe(false);
});

it("reads a PNG's size from its header, without unpacking it", () => {
  const png = Buffer.alloc(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12, "latin1");
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  expect(imageSize(png, "image/png")).toEqual({ width: 640, height: 480 });
});
