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
    return broker.images.setSizes(imageWorker, media.id, { width: 0, height: 0, sizes: [] });
  }
  try {
    const file = broker.images.file(imageWorker, media.id);
    const made = await makeSizesApart(new Uint8Array(await readFile(file.path)), media.mime);
    if (stop?.aborted) return media;
    return broker.images.setSizes(imageWorker, media.id, made);
  } catch {
    if (stop?.aborted) return media;
    return broker.images.setSizes(imageWorker, media.id, { width: 0, height: 0, sizes: [] });
  }
}

/**
 * Makes copies for every image that doesn't have them yet, one at a time, and returns how many. Then
 * the widths that images made earlier lack, once each: a failure there keeps the copies they have.
 */
export async function fillMediaSizes(broker: Broker, stop?: AbortSignal): Promise<number> {
  let done = await fillNew(broker, stop);
  for (const media of stop?.aborted ? [] : broker.images.missingWidths(imageWorker)) {
    if (stop?.aborted) return done;
    try {
      const file = broker.images.file(imageWorker, media.id);
      const made = await makeSizesApart(new Uint8Array(await readFile(file.path)), media.mime);
      if (stop?.aborted) return done;
      if (made.sizes.length) broker.images.setSizes(imageWorker, media.id, made);
    } catch {
      // Its file is gone or can't be read: it keeps what it has.
    }
    done++;
  }
  return done;
}

async function fillNew(broker: Broker, stop?: AbortSignal): Promise<number> {
  let done = 0;
  for (;;) {
    if (stop?.aborted) return done;
    const batch = broker.images.withoutSizes(imageWorker, 20);
    if (!batch.length) return done;
    for (const media of batch) {
      // A site that's closing has closed its database by the time the copies are made.
      if (stop?.aborted) return done;
      await makeMediaSizes(broker, media, stop);
      done++;
    }
  }
}
