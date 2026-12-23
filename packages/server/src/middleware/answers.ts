import { type Broker, pagePolicy, signedToken } from "@contentflurry/core";
import { originMarker, type Renderer, type RenderResult } from "@contentflurry/render";
import type { Context } from "hono";
import { type Cdn, cdnSeconds } from "../background/cdn.ts";
import { developerPage, mayShowDetails } from "./errors.ts";
import type { WhoAsks } from "./who-asks.ts";

/** What every page is sent with. */
export const publicHeaders: Record<string, string> = {
  // Only the site itself may show its pages in a frame, so another site can't trick a visitor into
  // pressing a button, such as a heart, under something else.
  "Content-Security-Policy": `${pagePolicy("'self'")}; frame-ancestors 'self'`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/** What the parts that answer visitors work with. */
export interface Answering {
  broker: Broker;
  renderer: Renderer;
  secret: string;
  who: WhoAsks;
  answers: Answers;
}

/** How the site's pages and files go out: their addresses, who may keep a copy, and what went wrong. */
export class Answers {
  private readonly site: {
    broker: Broker;
    secret: string;
    who: WhoAsks;
    publicUrl: string | undefined;
    cdn: Cdn | undefined;
    /** Show the full error to someone on this computer (see `mayShowDetails`). */
    showErrors: boolean;
  };

  constructor(site: Answers["site"]) {
    this.site = site;
  }

  /** The site's own address, for absolute links in feeds and head tags: the configured one, else this request's. */
  origin(c: Context): string {
    return this.site.publicUrl ?? new URL(c.req.url).origin;
  }

  withOrigin(text: string, c: Context): string {
    return text.replaceAll(originMarker, this.origin(c));
  }

  /** A draft's images aren't public yet, so each one's address gets an hour's pass of its own. */
  withMediaPasses(html: string): string {
    const { broker, secret } = this.site;
    return html.replace(/\/media\/([0-9a-f-]{36})\/[\w.%-]+/g, (url, media: string) =>
      broker.images.isPublic(media)
        ? url
        : `${url}?pass=${signedToken(secret, "media", media, Date.now() + 3_600_000)}`,
    );
  }

  /**
   * What a signed-in member gets is never kept, and the same address can show something else after
   * signing in or out, so nothing on the way may keep a guest's copy for someone else either.
   */
  pageHeaders(forMember: unknown): Record<string, string> {
    return {
      ...publicHeaders,
      "Content-Type": "text/html; charset=utf-8",
      ...(forMember
        ? { "Cache-Control": "private, no-store", Vary: "Cookie" }
        : this.site.who.hasMembers()
          ? { "Cache-Control": "private, no-cache", Vary: "Cookie" }
          : {}),
    };
  }

  /** Browsers ask each time, and Cloudflare answers them if it's set up. */
  keptByCdn(tags: readonly string[], seconds = cdnSeconds, always = false): Record<string, string> {
    const headers = this.site.cdn?.headers(tags, seconds, always) ?? {};
    return Object.keys(headers).length ? { "Cache-Control": "no-cache", ...headers } : {};
  }

  /** A page the theme failed to draw, for whoever is building the theme. */
  failure(c: Context, result: RenderResult): Response | undefined {
    return result.failure !== undefined && mayShowDetails(c, this.site.showErrors)
      ? developerPage(c, result.failure)
      : undefined;
  }
}
