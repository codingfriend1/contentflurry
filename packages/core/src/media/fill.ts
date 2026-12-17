import { readFile } from "node:fs/promises";
import type { Principal } from "../access/principal.ts";
import type { Media } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import { makeSizesApart } from "./apart.ts";
import { canResize } from "./sizes.ts";

/** Makes resized copies of images; it can't read drafts or change content. */
export const imageWorker: Principal = {
  id: "system:images",
  kind: "system",
  name: "Image sizes",
  permissions: [
    {
      can: ["see", "create", "write"],
      tables: ["images"],
      fields: ["all"],
      whose: "any",
      if: true,
    },
  ],
};

/** Makes and stores the resized copies of one image. A failure records "none", so it isn't retried. */
export async function makeMediaSizes(
  broker: Broker,
  media: Media,
  stop?: AbortSignal,
): Promise<Media> {
  if (!canResize(media.mime)) {
    return broker.setMediaSizes(imageWorker, media.id, { width: 0, height: 0, sizes: [] });
  }
  try {
    const file = broker.mediaFile(imageWorker, media.id);
    const made = await makeSizesApart(new Uint8Array(await readFile(file.path)), media.mime);
    if (stop?.aborted) return media;
    return broker.setMediaSizes(imageWorker, media.id, made);
  } catch {
    if (stop?.aborted) return media;
    return broker.setMediaSizes(imageWorker, media.id, { width: 0, height: 0, sizes: [] });
  }
}

/** Makes copies for every image that doesn't have them yet, one at a time, and returns how many. */
export async function fillMediaSizes(broker: Broker, stop?: AbortSignal): Promise<number> {
  let done = 0;
  for (;;) {
    if (stop?.aborted) return done;
    const batch = broker.mediaWithoutSizes(imageWorker, 20);
    if (!batch.length) return done;
    for (const media of batch) {
      // A site that's closing has closed its database by the time the copies are made.
      if (stop?.aborted) return done;
      await makeMediaSizes(broker, media, stop);
      done++;
    }
  }
}
