import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink } from "@contentflurry/admin";
import { createLogger, formatPretty, logFormatFor, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

async function site() {
  const dir = mkdtempSync(join(tmpdir(), "cf-log-"));
  writeFileSync(join(dir, "contentflurry.config.ts"), "export default {};\n");
  const lines: Record<string, unknown>[] = [];
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  const s = await createSite(
    dir,
    env,
    createLogger({ level: "debug", sink: (l) => lines.push(JSON.parse(l)) }),
  );
  return { ...s, lines };
}

describe("server logs", () => {
  it("logs each request with a request id the response also carries, and never the query", async () => {
    const { app, lines } = await site();
    const res = await app.request("/nowhere?token=abc123secret", {
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    const id = res.headers.get("x-request-id");
    expect(id).toMatch(/^[a-f0-9]{12}$/);
    const line = lines.find((l) => l.event === "http.request" && l.path === "/nowhere");
    expect(line).toMatchObject({
      level: "info",
      method: "GET",
      status: 404,
      ip: "203.0.113.0",
      requestId: id,
    });
    expect(typeof line?.ms).toBe("number");
    expect(JSON.stringify(lines)).not.toContain("abc123secret");
  });

  it("puts sign-ins and refusals in the log as security events, with who and from where", async () => {
    const { app, lines, secret } = await site();
    const link = new URL(createLoginLink(secret, "http://localhost"));
    const signin = await app.request(link.pathname + link.search, {
      headers: { "x-forwarded-for": "198.51.100.4" },
    });
    const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
    await app.request(link.pathname + link.search, {
      headers: { "x-forwarded-for": "198.51.100.4" },
    });
    const events = lines.filter((l) => String(l.event).startsWith("security."));
    // Each names the request that caused it, so it can be matched to the request line.
    expect(events.every((l) => typeof l.requestId === "string")).toBe(true);
    expect(events.map((l) => [l.event, l.level, l.ip])).toEqual([
      ["security.signin.link", "info", "198.51.100.0"],
      ["security.signin.failed", "warn", "198.51.100.0"],
    ]);
    // Requests made while signed in say who made them.
    await app.request("/admin", { headers: { cookie } });
    expect(lines.find((l) => l.event === "http.request" && l.path === "/admin")).toMatchObject({
      status: 200,
      actor: "user:owner",
    });
  });

  it("never logs an invite's secret or anyone's name", async () => {
    const { app, broker, lines } = await site();
    const owner = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] } as const;
    broker.principal(owner);
    const token = broker.invites.create(owner, { name: "Zebedee", roles: ["editor"] });
    expect((await app.request(`/admin/invite/${token}`)).status).toBe(200);
    const { principal } = broker.invites.accept(token, { name: "Zebedee" });
    broker.invites.create(owner, { name: "Zebedee", principalId: principal.id });
    broker.staff.update(owner, principal.id, { roles: ["writer"] });
    broker.staff.remove(owner, principal.id);

    const text = JSON.stringify(lines);
    expect(text).not.toContain(token);
    expect(text).not.toContain("Zebedee");
    expect(lines.some((l) => l.path === "/admin/invite/[hidden]")).toBe(true);
    // Still enough to audit: what happened, and to whom by id.
    for (const action of ["person.join", "person.signInLink", "person.role", "person.remove"]) {
      expect(
        lines.some((l) => String(l.event).endsWith(action) && l.target === principal.id),
        action,
      ).toBe(true);
    }
    // The admin's own Activity page keeps the name until the person is erased.
    expect(broker.activity.find(owner).entries.some((e) => e.summary === "Removed Zebedee")).toBe(
      true,
    );
  });

  it("reads well in a terminal: colors only for a real terminal, and NO_COLOR is respected", () => {
    expect(logFormatFor({}, true)).toEqual({ format: "pretty", colors: true });
    expect(logFormatFor({}, false)).toEqual({ format: "json", colors: false });
    expect(logFormatFor({ NO_COLOR: "" }, true)).toEqual({ format: "pretty", colors: false });
    expect(logFormatFor({ CONTENTFLURRY_LOG_FORMAT: "json" }, true).format).toBe("json");
    expect(logFormatFor({ CONTENTFLURRY_LOG_FORMAT: "pretty", FORCE_COLOR: "1" }, false)).toEqual({
      format: "pretty",
      colors: true,
    });
    const line = formatPretty(
      {
        time: "2026-12-15T04:20:00.000Z",
        level: "warn",
        msg: "Sign-in failed",
        event: "security.signin.failed",
        ip: "198.51.100.0",
        actor: "system:signin",
      },
      false,
    );
    expect(line).toMatch(
      /^\d\d:\d\d:\d\d WARN {2}\[security\.signin\.failed\] Sign-in failed {2}ip=198\.51\.100\.0 actor=system:signin$/,
    );
    expect(
      formatPretty(
        {
          time: "2026-12-15T04:20:00.000Z",
          level: "info",
          msg: "GET / 200",
          event: "http.request",
          method: "GET",
          path: "/",
          status: 200,
          ms: 4,
          requestId: "abc",
        },
        false,
      ),
    ).toMatch(/\[http\.request\] GET \/ 200 4ms {2}requestId=abc$/);
    expect(
      formatPretty({ time: "2026-12-15T04:20:00.000Z", level: "error", msg: "Boom" }, true),
    ).toContain("\x1b[31;1mERROR");
  });
});
