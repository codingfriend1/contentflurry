import { Broker, openDatabase, type Principal } from "@contentflurry/core";
import { shortIp } from "@contentflurry/middleware";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createLoginLink, mountAdmin, ownerPrincipal } from "../src/index.ts";

const agent: Principal = {
  id: "agent:claude-desktop",
  kind: "agent",
  name: "Claude",
  roles: ["claude"],
};
let db: ReturnType<typeof openDatabase>;
let broker: Broker;
let app: Hono;
let cookie: string;
let clock = Date.now();

const from = (ip: string) => ({ "x-forwarded-for": ip });

async function signIn(ip = "203.0.113.77") {
  const link = new URL(createLoginLink("s", "http://localhost"));
  const res = await app.request(link.pathname + link.search, { headers: from(ip) });
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return link;
}
const get = async (path: string) => (await app.request(path, { headers: { cookie } })).text();

beforeEach(async () => {
  clock = Date.now();
  db = openDatabase(":memory:");
  broker = new Broker({
    db,
    clock: () => {
      clock += 1000;
      return new Date(clock);
    },
    keepActivityDays: 30,
  });
  app = new Hono();
  // The server works out where each request came from before the admin sees it.
  app.use((c, next) => {
    c.set("visitor" as never, (c.req.header("x-forwarded-for") ?? "local") as never);
    return next();
  });
  mountAdmin(app, { broker, secret: "s", agentId: agent.id, clock: () => clock });
});

describe("activity", () => {
  it("shortens addresses so they aren't personal data", () => {
    expect(shortIp("203.0.113.77")).toBe("203.0.113.0");
    expect(shortIp("::ffff:198.51.100.9")).toBe("198.51.100.0");
    expect(shortIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe("2001:db8:85a3::");
    expect(shortIp("not an address")).toBe("unknown");
  });

  it("records sign-ins, reused links, refused forms and sign-outs, with where they came from", async () => {
    const link = await signIn();
    // The same link a second time, from somewhere else.
    await app.request(link.pathname + link.search, { headers: from("198.51.100.23") });
    // A form sent from another site.
    await app.request("/admin/logout", {
      method: "POST",
      body: new URLSearchParams({ _csrf: "nope" }),
      headers: {
        cookie,
        origin: "https://evil.test",
        host: "localhost",
        ...from("192.0.2.5"),
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    const entries = broker.activity.find(ownerPrincipal, { kind: "security" }).entries;
    expect(entries.map((e) => [e.action, e.ip])).toEqual([
      ["request.refused", "192.0.2.0"],
      ["signin.failed", "198.51.100.0"],
      ["signin.link", "203.0.113.0"],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/203\.0\.113\.77|198\.51\.100\.23|nope/);

    const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/activity"))?.[1] ?? "";
    await app.request("/admin/logout", {
      method: "POST",
      body: new URLSearchParams({ _csrf: csrf }),
      headers: {
        cookie,
        origin: "http://localhost",
        host: "localhost",
        ...from("203.0.113.80"),
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    expect(broker.activity.find(ownerPrincipal, { kind: "security" }).entries[0]).toMatchObject({
      action: "signout",
      principalId: ownerPrincipal.id,
      ip: "203.0.113.0",
    });
    await signIn();
    const page = await get("/admin/activity?kind=security");
    expect(page).toContain("Failed sign-in");
    expect(page).toContain("198.51.100.0");
    expect(page).toContain("2 failed sign-ins or refused requests in the last 24 hours");
  });

  it("filters by person and date, and exports a CSV that a spreadsheet can't run", async () => {
    await signIn();
    broker.createDraft(agent, "posts", { title: '=HYPERLINK("https://evil.test")', slug: "x" });
    expect(() =>
      broker.publish(agent, broker.find(ownerPrincipal, "posts", { drafts: true })[0]?.id ?? ""),
    ).toThrow();

    const claude = broker.activity.find(ownerPrincipal, { principalId: agent.id }).entries;
    expect(claude.map((e) => e.action)).toEqual(["request.denied", "content.create"]);
    expect(broker.activity.find(ownerPrincipal, { since: "2027-01-01T00:00:00Z" }).total).toBe(0);

    const csv = await (await app.request("/admin/activity.csv", { headers: { cookie } })).text();
    expect(csv.split("\r\n")[0]).toBe(
      '"time","person","for","action","summary","target","address","seal"',
    );
    expect(csv).not.toMatch(/(^|,)"=/m);
    expect(await get(`/admin/activity?person=${encodeURIComponent(agent.id)}`)).toContain(
      "Not allowed to publish",
    );
  });

  it("keeps activity only as long as the site says", async () => {
    await signIn();
    clock += 31 * 86_400_000;
    broker.recordSecurity({ action: "signin.failed", summary: "Later" });
    expect(broker.activity.prune()).toBe(1);
    expect(broker.activity.find(ownerPrincipal).entries.map((e) => e.summary)).toEqual(["Later"]);
  });

  it("says when something else changed the log, until the owner has looked into it", async () => {
    await signIn();
    const said = "Something changed this log";
    expect(await get("/admin/activity")).not.toContain(said);
    db.exec("UPDATE audit_log SET summary = 'Nothing to see'");
    expect(await get("/admin/activity")).toContain(said);
    expect(await get("/admin")).toContain("Something changed your activity log");

    const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/activity"))?.[1] ?? "";
    const res = await app.request("/admin/activity/accept", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ _csrf: csrf, confirm: "yes" }),
    });
    expect(res.headers.get("location")).toBe("/admin/activity?done=activity-accepted");
    expect(await get("/admin/activity")).not.toContain(said);
    expect(await get("/admin/activity")).toContain("Saw that this log had been changed");
  });

  it("only people who may read the log can see it", () => {
    expect(() => broker.activity.find(agent)).toThrow(
      expect.objectContaining({ code: "CF-AUTH011" }),
    );
  });
});
