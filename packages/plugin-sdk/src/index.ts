// The plugin SDK runs inside the plugin sandbox (QuickJS in WebAssembly), so it imports nothing at
// runtime: field builders here make the same plain objects as @contentflurry/schema.
import type { FieldDef, TypeDef } from "@contentflurry/schema";

export type { FieldDef, TypeDef };

/** Published (or, with permission, draft) content as a plugin sees it. */
export interface PluginDoc {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  status: string;
  data: Record<string, unknown>;
}

export interface QueryOptions {
  where?: Record<string, unknown>;
  orderBy?: [string, "asc" | "desc"];
  limit?: number;
  drafts?: boolean;
}

/** What a handler can do. Every call is checked against the permissions the owner approved. */
export interface PluginContext {
  /** The time the call started (ISO 8601). Plugins have no clock of their own. */
  now: string;
  query(type: string, options?: QueryOptions): PluginDoc[];
  get(id: string): PluginDoc | null;
  bySlug(type: string, slug: string): PluginDoc | null;
  /** Create a draft; returns it. Your plugin's own types need no permission. */
  create(type: string, data: Record<string, unknown>): PluginDoc;
  publish(id: string): PluginDoc;
  /** Needs `email:send`. Goes to the site owner only. */
  emailOwner(subject: string, text: string): void;
  log(message: string): void;
}

export type Handler = (input: unknown, ctx: PluginContext) => unknown;

export interface PluginManifest {
  /** Lowercase letters, digits and dashes, e.g. `newsletter`. */
  name: string;
  version: string;
  /** One plain sentence, shown to the owner before they approve the plugin. */
  description: string;
  /** What the plugin may do, e.g. `content:read:post` or `email:send`. Own types need none. */
  permissions?: string[];
  /** Content types the plugin owns. Names must start with the plugin's name, e.g. `newsletter_subscriber`. */
  types?: Record<string, TypeDef>;
  /** Theme slot → handler returning a fragment (`el(...)` nodes), e.g. `{ footer: "signupForm" }`. Handlers get `FragmentRequest`. */
  fragments?: Record<string, string>;
  /** Route name → handler, served at `POST /_p/<plugin>/<route>`. Handlers get `RouteRequest`. */
  routes?: Record<string, string>;
  handlers: Record<string, Handler>;
}

/** What a fragment handler receives. */
export interface FragmentRequest {
  slot: string;
  /** The address of the page it's for, such as `/contact`. Null on an error page. */
  path: string | null;
}

/** What a route handler receives. Core checks the request came from this site and limits its rate. */
export interface RouteRequest {
  route: string;
  /** Form fields, as strings. */
  form: Record<string, string>;
}

/** What a route handler returns: a message to show, or a site path to go to. */
export type RouteResponse = { message: string; back?: string } | { redirect: string };

/** A piece of page a plugin adds to a theme slot. Core turns it into safe HTML. */
export type FragmentNode =
  | string
  | { tag: string; attrs?: Record<string, string | number | boolean>; children?: FragmentNode[] };

export function el(
  tag: string,
  attrs: Record<string, string | number | boolean> | null,
  ...children: FragmentNode[]
): FragmentNode {
  return { tag, ...(attrs ? { attrs } : {}), children };
}

export function definePlugin(manifest: PluginManifest): PluginManifest {
  return manifest;
}

type Common = Omit<Extract<FieldDef, { kind: "text" }>, "kind" | "multiline" | "maxLength">;

export const f = {
  text: (o: Omit<Extract<FieldDef, { kind: "text" }>, "kind"> = {}): FieldDef => ({
    kind: "text",
    ...o,
  }),
  email: (o: Common = {}): FieldDef => ({ kind: "text", maxLength: 254, ...o }),
  boolean: (o: Common = {}): FieldDef => ({ kind: "boolean", ...o }),
  datetime: (o: Common = {}): FieldDef => ({ kind: "datetime", ...o }),
  int: (o: Omit<Extract<FieldDef, { kind: "number" }>, "kind"> = {}): FieldDef => ({
    kind: "number",
    int: true,
    ...o,
  }),
  enum: (values: readonly string[], o: Common = {}): FieldDef => ({ kind: "enum", values, ...o }),
  json: (o: Common = {}): FieldDef => ({ kind: "json", ...o }),
};

export const type = {
  collection: (def: Omit<TypeDef, "kind">): TypeDef => ({ kind: "collection", ...def }),
};
