// Spike: ContentFlurry's data broker and theme renderer inside one SQLite-backed Durable Object.
// It answers one question: can the core run on Cloudflare, and how long does a page take?
// Dummy content only; no admin, media or plugins yet.
import { DurableObject } from "cloudflare:workers";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten-core";
import { Broker } from "../../../packages/core/src/data/broker.ts";
import type { Principal } from "../../../packages/core/src/data/permissions.ts";
import { Renderer } from "../../../packages/render/src/renderer.ts";
import { provideEngine } from "../../../packages/render/src/sandbox.ts";
import { provideVendorModules } from "../../../packages/render/src/vendor.ts";
import quickjsWasm from "./quickjs.wasm";

// A Worker can't compile WebAssembly from bytes at run time; the module is imported instead.
provideEngine(newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmModule: quickjsWasm })));

import { durableDatabase } from "./sqlite.ts";
import theme from "./theme.json";

const owner: Principal = { id: "spike-owner", kind: "user", name: "Owner", role: "owner" };

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const lorem =
  "Sample text for timing the renderer. It has a few sentences, so a page is about the length of a real article.";

export class Site extends DurableObject {
  private renderer: Renderer;
  private uncached: Renderer;
  private broker: Broker;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    const started = Date.now();
    const db = durableDatabase(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));
    this.broker = new Broker({ db: db as never });
    provideVendorModules(theme.vendor);
    const loaded = { modules: theme.modules, css: theme.css, fonts: {} };
    this.renderer = new Renderer({ broker: this.broker, theme: loaded });
    this.uncached = new Renderer({ broker: this.broker, theme: loaded, cache: false });
    if (!this.broker.query(owner, "post", { drafts: true }).length) this.seed();
    console.log(`Started in ${Date.now() - started} ms`);
  }

  private seed(): void {
    for (let i = 1; i <= 30; i++) {
      const d = this.broker.createDraft(owner, "post", {
        title: `Sample post ${i}`,
        slug: `sample-${i}`,
        excerpt: lorem,
        body: { type: "doc", content: Array.from({ length: 12 }, () => paragraph(lorem)) },
      });
      this.broker.publish(owner, d.id);
    }
    const about = this.broker.createDraft(owner, "page", {
      title: "About",
      slug: "about",
      body: { type: "doc", content: [paragraph(lorem)] },
    });
    this.broker.publish(owner, about.id);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const renderer = url.searchParams.has("nocache") ? this.uncached : this.renderer;
    const t = performance.now();
    const result =
      url.pathname === "/search"
        ? await renderer.renderSearch(url.searchParams.get("q") ?? "")
        : await renderer.render(url.pathname);
    const ms = performance.now() - t;
    return new Response(result.html ?? "Not found", {
      status: result.status,
      headers: { "content-type": "text/html; charset=utf-8", "x-render-ms": ms.toFixed(1) },
    });
  }
}

export default {
  async fetch(request: Request, env: { SITE: DurableObjectNamespace<Site> }): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/favicon.ico") return new Response(null, { status: 404 });
    return env.SITE.get(env.SITE.idFromName("site")).fetch(request);
  },
};
