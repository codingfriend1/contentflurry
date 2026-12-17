/** First parts of an address the server answers itself. */
const reservedPrefixes = ["admin", "account", "api", "feed", "media", "rss", "search"];

/** What's wrong with a prefix, in a few words, or null. */
export function prefixProblem(prefix: string): string | null {
  if (!prefix) return null;
  if (prefix.length > 60 || !/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,2}$/.test(prefix))
    return "use small letters, numbers and dashes, with at most three parts";
  if (reservedPrefixes.includes(prefix.split("/")[0] as string))
    return "ContentFlurry uses that address itself";
  return null;
}
