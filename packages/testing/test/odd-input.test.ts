import { createLoginLink } from "@contentflurry/admin";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fill, type TestSite, testSite } from "../test-site.ts";

// Bots, old links and half-filled forms send anything. Whatever comes in, the site answers with a
// page that says what's wrong, and never breaks.

let test: TestSite;
let cookie = "";
let key = "";

beforeAll(async () => {
  test = await testSite();
  await fill(test);
  const { site, owner } = test;
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  const res = await site.app.request(link.pathname + link.search);
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  key = site.broker.createApiKey(owner, {
    name: "Odd",
    roles: ["editor"],
    publish: true,
    days: 30,
  });
});
afterAll(() => test?.close());

const odd = [
  "none",
  "__proto__",
  "constructor",
  "%00",
  "%E0%A4%A",
  "..%2F..%2Fetc%2Fpasswd",
  "'%20OR%201=1--",
  "%F0%9F%8C%BB",
  "-1",
  "a".repeat(3000),
];

const routes = () => {
  const seen = new Set<string>();
  return (test.site.app.routes as { method: string; path: string }[]).filter(
    ({ method, path }) =>
      method !== "ALL" && !seen.has(`${method} ${path}`) && seen.add(`${method} ${path}`),
  );
};
const fillIn = (path: string, value: string) =>
  path.replace(/:\w+(\{[^}]*\})?/g, () => value).replace(/\*/g, () => value);

async function ask(path: string, init: RequestInit = {}): Promise<number> {
  const headers = { cookie, host: "localhost", origin: "http://localhost", ...init.headers };
  const res = await test.site.app.request(path, { ...init, headers });
  await res.arrayBuffer();
  return res.status;
}

it("answers any address", async () => {
  const broken: string[] = [];
  for (const { method, path } of routes().filter((r) => r.method === "GET"))
    for (const value of path.includes(":") || path.includes("*") ? odd : [""]) {
      const to = fillIn(path, value);
      const status = await ask(to, { headers: { authorization: `Bearer ${key}` } });
      if (status >= 500) broken.push(`${method} ${to.slice(0, 90)}: ${status}`);
    }
  expect(broken).toEqual([]);
}, 120_000);

it("answers any search, filter and page number", async () => {
  const names =
    "q page shown sort status type id role n was name edit done on show from to theme path query year month limit offset cursor fields filter folder look saved version step moved undo";
  const broken: string[] = [];
  for (const { path } of routes().filter((r) => r.method === "GET" && !r.path.includes(":"))) {
    if (path.includes("*")) continue;
    for (const value of odd) {
      const to = `${path}?${names
        .split(" ")
        .map((n) => `${n}=${value}`)
        .join("&")}`;
      const status = await ask(to, { headers: { authorization: `Bearer ${key}` } });
      if (status >= 500) broken.push(`${path} with ${value.slice(0, 30)}: ${status}`);
    }
  }
  expect(broken).toEqual([]);
}, 120_000);

it("answers any form, empty or full of nonsense", async () => {
  const names =
    "id ids name query shared action confirm view title slug body _id _version _then restore forever allow publish reach role paused days url event message provider host port username password from topic zone token version plugin slot go place package plain reset key typed type post any ids files folder focusX focusY alt open endpoint bucket accessKey secretKey region publicName credential group ends choice delete member description extra then combine email text join wait help approve publish_at to on updates updatesAsked timezone";
  const token = async () => {
    const page = await test.site.app.request("/admin/account", { headers: { cookie } });
    return /name="_csrf" value="([^"]+)"/.exec(await page.text())?.[1] ?? "";
  };
  const csrf = await token();
  // Signing out ends the session the rest need.
  const last = ["/admin/logout"];
  const broken: string[] = [];
  for (const { method, path } of routes().filter((r) => r.method !== "GET")) {
    if (last.includes(path)) continue;
    for (const value of ["", "none", "__proto__", "\u0000", "a".repeat(3000)]) {
      const to = fillIn(path, encodeURIComponent(value || "none"));
      const fields = value ? names.split(" ").map((n) => [n, value]) : [];
      const forms: RequestInit[] = [{ body: new URLSearchParams([["_csrf", csrf], ...fields]) }];
      if (path.startsWith("/api") || path.startsWith("/mcp"))
        for (const body of [
          "",
          "{",
          "null",
          "[]",
          '"x"',
          JSON.stringify(Object.fromEntries(fields)),
        ])
          forms.push({
            body,
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          });
      for (const form of forms) {
        const status = await ask(to, { method, ...form });
        if (status >= 500) broken.push(`${method} ${path} with "${value.slice(0, 20)}": ${status}`);
      }
    }
  }
  expect(broken).toEqual([]);
  expect(await token(), "still signed in at the end").toBe(csrf);
}, 120_000);

it("says what went wrong inside the admin, and as data to a script that asked for data", async () => {
  const send = async (accept: string) => {
    const home = await test.site.app.request("/admin/account", { headers: { cookie } });
    const token = /name="_csrf" value="([^"]+)"/.exec(await home.text())?.[1] ?? "";
    return test.site.app.request("/admin/media/none", {
      method: "POST",
      headers: { cookie, host: "localhost", origin: "http://localhost", accept },
      body: new URLSearchParams({ _csrf: token, alt: "A field" }),
    });
  };
  const page = await send("text/html");
  expect(page.status).toBe(404);
  expect(await page.text()).toContain("Back to the admin");
  const data = await send("application/json");
  expect(data.status).toBe(404);
  expect(data.headers.get("content-type")).toContain("application/problem+json");
  expect(await data.json()).toMatchObject({
    code: expect.stringMatching(/^CF-/),
    fix: expect.any(String),
  });
});
