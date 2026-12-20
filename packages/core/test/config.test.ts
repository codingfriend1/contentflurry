import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ContentFlurryError, loadConfig, parseConfig, readEnv } from "../src/index.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../testing/fixtures/${name}`, import.meta.url));

describe("loadConfig", () => {
  it("loads and validates a TypeScript config without a build step", async () => {
    const config = await loadConfig(fixture("basic-site"));
    expect(config.site.defaultLocale).toBe("en");
    expect(Object.keys(config.content)).toEqual(["sermons"]);
    expect(config.content.sermons).toMatchObject({ kind: "collection", route: "/sermons/:slug" });
  });

  it("reports a missing config with CF-CFG001", async () => {
    await expect(loadConfig(fixture("does-not-exist"))).rejects.toMatchObject({
      code: "CF-CFG001",
    });
  });

  it("reports a config that throws with CF-CFG002", async () => {
    await expect(loadConfig(fixture("broken-site"))).rejects.toMatchObject({ code: "CF-CFG002" });
  });

  it("lists every invalid setting with CF-CFG003 and a fix", async () => {
    const err: unknown = await loadConfig(fixture("invalid-site")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContentFlurryError);
    const cfErr = err as ContentFlurryError;
    expect(cfErr.code).toBe("CF-CFG003");
    expect(cfErr.message).toContain("site.defaultLocale");
    expect(cfErr.message).toContain("content.BlogPost");
    expect(cfErr.message).toContain("colour");
    expect(cfErr.fix.length).toBeGreaterThan(0);
  });

  it.each(["all", "images", "people"])("refuses a type called %s", (name) => {
    expect(() => parseConfig({ content: { [name]: { fields: {} } } })).toThrow(
      /already the name of a part of the site/,
    );
  });

  it("reads each kind of content as a plain object", () => {
    const { content } = parseConfig({
      content: {
        orders: {
          one: "Order",
          titleField: "email",
          fields: { email: { kind: "text" }, name: { kind: "text" } },
          personal: { emailField: "email", otherFields: ["name"], deleteAfterDays: 30 },
        },
        notices: { public: true, fields: {} },
      },
    });
    expect(content.orders).toMatchObject({
      kind: "collection",
      one: "Order",
      title: "email",
      personal: { emailField: "email", otherFields: ["name"], deleteAfterDays: 30 },
    });
    expect(content.notices).toMatchObject({ kind: "collection", shown: true });
  });

  it("still opens a site whose settings have the old, empty `types`", () => {
    expect(parseConfig({ types: {} }).content).toEqual({});
    expect(() => parseConfig({ types: { event: { kind: "collection", fields: {} } } })).toThrow(
      /called `content` now/,
    );
  });

  it("refuses a page address on a type there's only one of", () => {
    expect(() =>
      parseConfig({ content: { notes: { single: true, url: "/notes/:slug", fields: {} } } }),
    ).toThrow(/only one/);
  });

  it("says which personal field is missing, by its new name", () => {
    expect(() =>
      parseConfig({
        content: {
          orders: {
            fields: { email: { kind: "text" } },
            personal: { emailField: "email", otherFields: ["name"], deleteAfterDays: 30 },
          },
        },
      }),
    ).toThrow(/otherFields/);
  });

  it("fills defaults for an empty config", () => {
    expect(parseConfig({})).toEqual({
      site: { defaultLocale: "en", locales: ["en"], keepVersions: 30, keepActivityDays: 90 },
      theme: "@contentflurry/theme-starter",
      plugins: [],
      content: {},
    });
  });
});

describe("readEnv", () => {
  it("uses defaults", () => {
    expect(readEnv({})).toMatchObject({ port: 4321, dataDir: "./data", logLevel: "info" });
  });

  it("takes the port a host gives in PORT, and where to listen", () => {
    expect(readEnv({ PORT: "3000" })).toMatchObject({ port: 3000, host: "127.0.0.1" });
    expect(readEnv({ PORT: "3000", CONTENTFLURRY_PORT: "8080" }).port).toBe(8080);
    expect(readEnv({ CONTENTFLURRY_HOST: "0.0.0.0" }).host).toBe("0.0.0.0");
  });

  it.each([
    ["CONTENTFLURRY_PORT", "abc"],
    ["CONTENTFLURRY_PORT", "70000"],
    ["CONTENTFLURRY_LOG_LEVEL", "loud"],
    ["CONTENTFLURRY_PUBLIC_URL", "not a url"],
  ])("rejects %s=%s with CF-ENV001", (name, value) => {
    expect(() => readEnv({ [name]: value })).toThrow(
      expect.objectContaining({ code: "CF-ENV001" }),
    );
  });
});
