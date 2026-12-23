# Images

Smaller copies of an uploaded image, and photos without the place they were taken.

```ts
import { canResize, makeSizesApart, stripLocation } from "@contentflurry/images";

const stored = stripLocation(upload.bytes, upload.mime); // same picture, no GPS position
if (canResize(upload.mime)) {
  const made = await makeSizesApart(stored, upload.mime); // in a thread of its own
  for (const { width, bytes } of made.sizes) await save(`w${width}.webp`, bytes);
}
```

- **Sizes.** WebP copies at 160, 320, 480, 720, 960 and 1600 pixels wide, only those smaller than the original. JPEG, PNG and WebP can be resized; GIF and SVG are kept as they are.
- **No native modules.** The codecs (jSquash) run as WebAssembly, so nothing needs building and nothing runs outside the process.
- **Apart.** `makeSizesApart` resizes in a worker thread, so the app goes on answering meanwhile. The thread closes after 30 seconds with nothing to do. `makeSizes` does the same in the thread you call it from.
- **Safe with strange files.** `imageSize` reads the size from the header without unpacking anything, and an image that claims more than 60 million pixels isn't unpacked.
- **No location.** `stripLocation` removes GPS entries, XMP, IPTC and PNG text without re-encoding, so the picture itself is untouched and photos stay the right way up.
