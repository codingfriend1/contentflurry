// markdown-it-footnote ships no types, and its DefinitelyTyped types target an older markdown-it.
declare module "markdown-it-footnote" {
  import type { PluginSimple } from "markdown-it";

  const footnote: PluginSimple;
  export default footnote;
}
