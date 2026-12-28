import { readOptions, strangeOption } from "@contentflurry/collections";
import { sizedName } from "@contentflurry/images";
import type { Principal } from "../access/principal.ts";
import type { Media } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import { isPicture } from "../data/images/file-kinds.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Ask, isRecord, whole } from "./ask.ts";
import type { ContentServiceOptions } from "./content.ts";

/** A picture as code gets it: what an `<img>` needs. */
export interface Picture {
  id: string;
  url: string;
  alt: string;
  caption: string;
  width: number | null;
  height: number | null;
  mime: string;
  /** For `<img srcset>`: the smaller copies and the original, or "" when there are none. */
  srcset: string;
  /** The part that stays in view where a design crops it, in percent from the left and the top. */
  focus: { x: number; y: number };
}

/** Sizes by name, as widths. A number works too, and so does "original". */
export const sizeNames: Readonly<Record<string, number>> = { small: 480, medium: 960, large: 1600 };

/** What `size` asks for: a width, or null for the original. Anything else is a mistake. */
export function sizeOf(size: unknown): number | null {
  if (size === undefined || size === "original") return null;
  if (typeof size === "string" && Object.hasOwn(sizeNames, size)) return sizeNames[size] ?? null;
  if (typeof size === "number" && Number.isInteger(size) && size > 0) return size;
  throw new ContentFlurryError("CF-QRY006", {
    type: "media",
    verb: "find",
    reason: '`size` is "small", "medium", "large", "original" or a width, such as 800',
  });
}

/**
 * The picture at the smallest copy at least `width` wide, or the original when there's none. Only
 * copies the site already made are given, so asking for any size never makes a new file.
 */
export function picture(m: Media, width: number | null = null): Picture {
  const base = {
    id: m.id,
    alt: m.alt,
    caption: m.caption,
    srcset: m.srcset,
    focus: m.focus,
  };
  const copy =
    width === null ? undefined : [...m.widths].sort((a, b) => a - b).find((w) => w >= width);
  if (copy === undefined || !m.width || !m.height)
    return { ...base, url: m.url, width: m.width, height: m.height, mime: m.mime };
  return {
    ...base,
    url: `/media/${m.id}/${sizedName(copy)}`,
    width: copy,
    height: Math.round((m.height * copy) / m.width),
    mime: "image/webp",
  };
}

const options = ["query", "limit", "after", "size"];
const queries = ["folder", "tag"];

/**
 * `content.media`: the site's images, asked like any collection. What someone sees is decided where
 * images are kept (`Images`): those on live pages are there for anyone, the rest needs a role.
 */
export class MediaContent {
  private readonly broker: Broker;
  private readonly p: Principal;
  private readonly options: ContentServiceOptions;

  constructor(broker: Broker, p: Principal, options: ContentServiceOptions) {
    this.broker = broker;
    this.p = p;
    this.options = options;
  }

  call(verb: string, ask: Ask): unknown {
    const wrong = (reason: string) =>
      new ContentFlurryError("CF-QRY006", { type: "media", verb, reason });
    const asked = ask.options === undefined ? {} : ask.options;
    if (!isRecord(asked)) throw wrong("its options aren't an object");
    const strange = strangeOption(asked, options, []);
    if (strange) throw wrong(strange);
    const width = sizeOf(asked.size);
    switch (verb) {
      case "get": {
        // A media field that's empty, such as a post without a cover, has no picture.
        if (ask.which === undefined || ask.which === null || ask.which === "") return null;
        if (typeof ask.which !== "string") throw wrong("give the id of an image");
        return this.get([ask.which], width)[0] ?? null;
      }
      case "find":
        return this.broker.images
          .find(this.p, this.query(asked, wrong))
          .map((m) => picture(m, width));
      default:
        if (verb === "count" && ask.every)
          return this.broker.images.count(this.p, this.query(asked, wrong));
        throw wrong("there is no such verb for images");
    }
  }

  /** These images, at this width, in the same order. One that isn't there, or isn't open, is left out. */
  get(ids: readonly string[], width: number | null = null): Picture[] {
    return ids.flatMap((id) => {
      this.options.onRead?.(`media:${id}`);
      const m = this.broker.images.get(this.p, id);
      return m && isPicture(m) ? [picture(m, width)] : [];
    });
  }

  private query(asked: Ask, wrong: (reason: string) => Error) {
    const { query, limit = 60 } = readOptions(asked, wrong);
    const name = Object.keys(query).find((key) => !queries.includes(key));
    if (name) throw wrong(`images can be found by their \`folder\` or a \`tag\`, not \`${name}\``);
    for (const value of Object.values(query))
      if (typeof value !== "string") throw wrong('a folder or a tag is a name, such as "Garden"');
    return {
      query: { ...(query as { folder?: string; tag?: string }), kind: "image" as const },
      limit: whole(limit, 60, 1, 1000),
      ...(typeof asked.after === "string" ? { after: asked.after } : {}),
    };
  }
}
