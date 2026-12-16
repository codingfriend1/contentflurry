import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ContentFlurryError, loadConfig, parseConfig, readEnv } from "../src/index.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../testing/fixtures/${name}`, import.meta.url));

describe("loadConfig", () => {
  it("loads and validates a TypeScript config without a build step", async () => {
    const config = await loadConfig(fixture("basic-site"));
    expect(config.site.defaultLocale).toBe("en");
    expect(Object.keys(config.types)).toEqual(["sermon"]);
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
    expect(cfErr.message).toContain("types.BlogPost");
    expect(cfErr.message).toContain("colour");
    expect(cfErr.fix.length).toBeGreaterThan(0);
  });

  it.each(["everything", "images", "people"])("refuses a type called %s", (name) => {
    const types = { [name]: { kind: "collection", fields: {} } } as never;
    expect(() => parseConfig({ types })).toThrow(/already the name of a part of the site/);
  });

  it("fills defaults for an empty config", () => {
    expect(parseConfig({})).toEqual({
      site: { defaultLocale: "en", locales: ["en"], keepVersions: 30, keepActivityDays: 90 },
      theme: "@contentflurry/theme-starter",
      plugins: [],
      types: {},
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
