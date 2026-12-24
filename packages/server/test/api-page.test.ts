import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, type Principal, readEnv } from "@contentflurry/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createSite, type Site } from "../src/index.ts";
import { runAs } from "../src/web-api/api.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
let site: Site;
let owner: Principal;
let cookie: string;

beforeEach(async () => {
  site = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-api-page-")) }),
    createLogger({ sink: () => {} }),
  );
  owner = site.broker.principal(ownerPrincipal);
  cookie = `cf_session=${site.broker.sessions.start(owner.id)}`;
});

const as = (role: string) => {
  const { broker } = site;
  return `cf_session=${broker.invites.accept(broker.invites.create(owner, { name: role, roles: [role] })).session}`;
};
const open = async (path: string, who = cookie) => {
  const res = await site.app.request(path, { headers: { cookie: who, host: "localhost" } });
  return { status: res.status, text: await res.text() };
};
const run = async (operation: string, fields: Record<string, string> = {}, who = cookie) => {
  const token = /name="_csrf" value="([^"]+)"/.exec((await open("/admin/account", who)).text)?.[1];
  const body = new FormData();
  body.append("_csrf", token ?? "");
  body.append("operation", operation);
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  const res = await site.app.request("/admin/api/run", {
    method: "POST",
    headers: { cookie: who, host: "localhost", origin: "http://localhost" },
    body,
  });
  const text = await res.text();
  const answer = /class="api-answer"[\s\S]*?<\/section>/.exec(text)?.[0] ?? "";
  return { status: res.status, answer: answer.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"') };
};

describe("the API page in the admin", () => {
  it("has what a person's role allows, and is only for people signed in", async () => {
    const mine = (await open("/admin/api")).text;
    for (const id of ["list_posts", "create_posts", "publish_posts", "add_image", "search"])
      expect(mine).toContain(`#${id}"`);
    const theirs = (await open("/admin/api", as("reviewer"))).text;
    expect(theirs).toContain('#list_posts"');
    // Someone who can't see drafts isn't told of a way to ask for them.
    expect((await open("/admin/api/posts")).text).toContain("query:drafts");
    for (const id of ["create_posts", "update_posts", "publish_posts", "add_image", "update_image"])
      expect(theirs).not.toContain(`#${id}"`);
    for (const path of ["/admin/api", "/admin/api/posts"]) {
      const nobody = await open(path, "");
      expect(nobody.status).not.toBe(200);
      expect(nobody.text).not.toContain("list_posts");
    }
    expect((await open("/admin/api/nothing")).status).toBe(404);
  });

  it("runs a request as the person, and shows the answer", async () => {
    const made = await run("create_posts", {
      body: '{"fields":{"title":"From the page","slug":"from-the-page"}}',
    });
    expect(made.answer).toContain("201");
    const [post] = site.broker.find(owner, "posts", { drafts: true });
    expect(post).toMatchObject({ status: "draft", data: { title: "From the page" } });
    const list = await run("list_posts", { "query:drafts": "true", "query:limit": "5" });
    expect(list.answer).toContain("GET /api/v1/content/posts?drafts=true&amp;limit=5");
    expect(list.answer).toContain('"title": "From the page"');

    const at = { "path:id": post?.id as string };
    const old = await run("publish_posts", { ...at, "header:If-Match": "not-it" });
    expect(old.answer).toContain("412");
    const live = await run("publish_posts", {
      ...at,
      "header:If-Match": post?.versionId as string,
    });
    expect(live.answer).toContain("200");
    expect(site.broker.get(owner, post?.id as string).status).toBe("published");
  });

  it("shows a mistake as the API's own answer", async () => {
    const { status, answer } = await run("create_posts", { body: "{oops" });
    expect(status).toBe(200);
    expect(answer).toContain("CF-API006");
    const same = { body: '{"fields":{"title":"Soup","slug":"soup"}}' };
    await run("create_posts", same);
    expect((await run("create_posts", same)).answer).toContain("CF-DOC004");
    expect((await run("get_posts", { "path:id": "../../me" })).answer).toContain("CF-DOC001");
  });

  it("runs nothing that a role doesn't allow, whatever the form says", async () => {
    const reviewer = as("reviewer");
    const before = site.broker.count(owner, "posts", { drafts: true });
    const refused = await run("create_posts", { body: '{"fields":{"title":"No"}}' }, reviewer);
    expect(refused).toMatchObject({ status: 404, answer: "" });
    expect(site.broker.count(owner, "posts", { drafts: true })).toBe(before);
    expect((await run("toString")).status).toBe(404);
  });

  it("never runs without the admin's own form", async () => {
    const body = new FormData();
    body.append("operation", "list_posts");
    for (const origin of ["http://localhost", "https://evil.example"]) {
      const res = await site.app.request("/admin/api/run", {
        method: "POST",
        headers: { cookie, host: "localhost", origin },
        body,
      });
      expect(res.status).toBe(403);
    }
  });

  it("leaves asking for a passkey to the admin", async () => {
    const { broker } = site;
    broker.sensitiveActions.set(owner, ["publish posts"]);
    const post = broker.createDraft(owner, "posts", { title: "Soup", slug: "soup" });
    const request = new Request(`http://localhost/content/posts/${post.id}/publish`, {
      method: "POST",
      headers: { "If-Match": `"${post.versionId}"` },
    });
    await expect(runAs(broker)({ ...owner, confirmed: false }, request)).rejects.toMatchObject({
      code: "CF-AUTH008",
    });
    expect(broker.get(owner, post.id, { drafts: true }).status).toBe("draft");
  });
});
