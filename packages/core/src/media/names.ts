// Kept apart from the codecs in sizes.ts, so code that only needs the names (the broker) doesn't
// load WebAssembly or read files at import time.

/** Widths made for each image, smallest first. Only widths smaller than the original are made. */
export const imageWidths = [480, 960, 1600] as const;

/** The file name of a resized copy. */
export const sizedName = (width: number) => `w${width}.webp`;
