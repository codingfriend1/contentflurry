import type { FreshParts } from "./fresh.ts";

/** What comes of drawing a page. */
export interface RenderResult {
  status: number;
  html?: string;
  location?: string;
  /** Only members can open this page, and it was asked for as someone who isn't one. */
  private?: true;
  tags: string[];
  /** Why a render failed, for whoever is checking a theme (not shown to visitors). */
  error?: string;
  /** The error itself, for the developer's error page. Never sent to a visitor. */
  failure?: unknown;
  /** Parts still to be filled in, which happens each time the page is asked for. */
  fresh?: FreshParts;
}

/** A tag for a page that lacks something because a plugin failed, so it's drawn again next time. */
export const unfinished = "unfinished";
/** Whether it's a whole page, that can be shown again. */
export const mayStore = (result: RenderResult) =>
  result.status < 500 && !result.tags.includes(unfinished);
