import { parentPort } from "node:worker_threads";
import { makeSizes } from "./sizes.ts";

// Makes resized copies in a thread of its own: an image takes the codecs up to a second, and the
// site's own thread would answer nobody meanwhile.

parentPort?.on(
  "message",
  async ({ id, bytes, mime }: { id: number; bytes: Uint8Array; mime: string }) => {
    try {
      const made = await makeSizes(bytes, mime);
      parentPort?.postMessage({ id, made });
    } catch (err) {
      parentPort?.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
    }
  },
);
