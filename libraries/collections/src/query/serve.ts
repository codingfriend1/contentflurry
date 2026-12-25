import { didYouMean, nearest } from "@contentflurry/errors";

/*
 * The other end of the client (`collections()`): each request, as it comes out of code nobody
 * checked, is looked at before anything runs. The collection has to be one there is, the verb one it
 * has, each option one there is, and a version named where the verb needs one. Only then does it
 * reach the app's own handler for that verb, which answers it.
 */

/** A request as the client sends it. Nothing in it is known to be what it should be. */
export type Request = Record<string, unknown>;

export const isRecord = (v: unknown): v is Request =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One verb, and how the app answers it. */
export interface Verb {
  /** It says which version it's about, by its id, such as `revert`. */
  version?: boolean;
  run(collection: string, request: Request, options: Request): unknown;
}

export interface Serving {
  /** The fields of a collection, or undefined when there's none of that name. */
  fields(collection: string): readonly string[] | undefined;
  /** The options a request can have, such as `query` and `limit`. */
  options: readonly string[];
  /** The ones to suggest when an option is misspelled, when only some are for everyone. */
  suggest?: readonly string[];
  /** What a collection can be asked: `find`, `get`, `create`… */
  verbs: Readonly<Record<string, Verb>>;
  /** What can be done to every match of `find`, such as `find({ … }).count()`. */
  every: Readonly<Record<string, Verb>>;
  /** The app's own error for a collection there's none of. */
  unknown(collection: string): Error;
  /** The app's own error for a request that's wrong, with a sentence saying why. */
  wrong(collection: string, verb: string, reason: string): Error;
}

/**
 * An option that isn't one is a mistake, and leaving it out would ask for everything:
 * `find({ slug: "old" }).remove()` would empty a collection. A sentence saying what was meant, or null.
 */
export function strangeOption(
  options: Request,
  known: readonly string[],
  fields: readonly string[],
  suggest: readonly string[] = known,
): string | null {
  const name = Object.keys(options).find(
    (key) => options[key] !== undefined && !known.includes(key),
  );
  if (!name) return null;
  const meant = nearest(name, fields);
  return meant || ["where", "filter"].includes(name)
    ? `\`${name}\` isn't an option. What to look for goes in \`query\`, such as { query: { ${meant ?? "slug"}: … } }`
    : `\`${name}\` isn't an option. ${didYouMean(name, suggest)}`;
}

/** Answers what the client asks (`Call`), each request checked first. */
export function serve(serving: Serving) {
  return (collection: string, verb: string, request: Request): unknown => {
    const wrong = (reason: string) => serving.wrong(collection, verb, reason);
    const fields = serving.fields(collection);
    if (!fields) throw serving.unknown(collection);
    const options = request.options === undefined ? {} : request.options;
    if (!isRecord(options)) throw wrong("its options aren't an object");
    const strange = strangeOption(options, serving.options, fields, serving.suggest);
    if (strange) throw wrong(strange);
    const one = request.every ? serving.every[verb] : serving.verbs[verb];
    if (!one || !Object.hasOwn(request.every ? serving.every : serving.verbs, verb))
      throw wrong(request.every ? "it can't be done to every match" : "there is no such verb");
    if (one.version && (typeof request.version !== "string" || !request.version))
      throw wrong("say which version, by its id");
    return one.run(collection, request, options);
  };
}
