import { describe, expect, it } from "vitest";
import { createLogger } from "../src/index.ts";

describe("createLogger", () => {
  it("writes JSON lines at or above the level, with child fields", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "info", sink: (l) => lines.push(l) }).child({ area: "test" });
    log.debug("hidden");
    log.warn("shown", { n: 1 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      level: "warn",
      msg: "shown",
      area: "test",
      n: 1,
    });
  });

  it("never writes secrets or email addresses, wherever they turn up", () => {
    const lines: string[] = [];
    const log = createLogger({ sink: (l) => lines.push(l) }).child({ sessionId: "s3ss10n" });
    const hash = "a".repeat(64);
    log.error("Sign-in failed for reader@example.com", {
      password: "hunter2",
      apiKey: "k-123",
      headers: { authorization: "Bearer abc.def.ghi", cookie: "cf_session=xyz" },
      url: "https://site.test/admin/login?n=abc123&sig=def456&next=/admin",
      error: new Error(`token ${hash} rejected for writer@example.org`),
      nested: [{ secret: "shh" }, { github: "ghp_ABCDEFGHIJKLMNOPQRSTUV" }],
      path: "/admin/edit/01a2-b3c4",
      count: 3,
      empty: "",
    });
    const out = lines[0] ?? "";
    for (const leaked of [
      "hunter2",
      "k-123",
      "abc.def.ghi",
      "xyz",
      "abc123",
      "def456",
      hash,
      "shh",
      "ghp_ABCDEFGHIJKLMNOPQRSTUV",
      "s3ss10n",
      "example.com",
      "example.org",
    ]) {
      expect(out).not.toContain(leaked);
    }
    // Everything else is kept, so the log is still useful.
    expect(JSON.parse(out)).toMatchObject({
      msg: "Sign-in failed for [email]",
      path: "/admin/edit/01a2-b3c4",
      count: 3,
      url: "https://site.test/admin/login?n=[hidden]&sig=[hidden]&next=/admin",
    });
  });
});
