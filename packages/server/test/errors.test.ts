import { ContentFlurryError, createLogger } from "@contentflurry/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { handleErrors } from "../src/middleware/errors.ts";

function app() {
  const lines: Record<string, unknown>[] = [];
  const a = new Hono();
  handleErrors(a, createLogger({ sink: (line) => lines.push(JSON.parse(line)) }));
  a.get("/crash", () => {
    throw new Error("database password is hunter2 at /srv/site/data/site.db");
  });
  a.get("/known", () => {
    throw new ContentFlurryError("CF-DOC001", { what: "post", id: "abc" });
  });
  return { a, lines };
}

const json = { accept: "application/json" };
const rfc9457 = ["type", "title", "status", "detail"];

describe("errors", () => {
  it("answers an unexpected error with only a safe message and a reference that matches the log", async () => {
    const { a, lines } = app();
    const res = await a.request("/crash", { headers: json });
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = await res.json();
    for (const key of rfc9457) expect(body).toHaveProperty(key);
    expect(JSON.stringify(body)).not.toMatch(/hunter2|\/srv|site\.db|Error:|at /);
    expect(body.reference).toMatch(/^[0-9a-f]{12}$/);
    expect(lines[0]).toMatchObject({ level: "error", reference: body.reference, path: "/crash" });
    expect(String(lines[0]?.error)).toContain("hunter2");

    const page = await a.request("/crash", { headers: { accept: "text/html" } });
    const html = await page.text();
    expect(page.status).toBe(500);
    expect(html).toContain("Something went wrong on our side");
    expect(html).toMatch(/Reference [0-9a-f]{12}/);
    expect(html).not.toContain("hunter2");
  });

  it("answers a known error with its code, status and fix", async () => {
    const { a, lines } = app();
    const res = await a.request("/known", { headers: json });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      type: "https://contentflurry.com/guides/error-codes#cf-doc001",
      status: 404,
      code: "CF-DOC001",
      detail: "No post with id abc was found.",
    });
    expect(lines).toEqual([]);
  });

  it("answers unknown addresses with a friendly 404", async () => {
    const { a } = app();
    const res = await a.request("/nowhere", { headers: json });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      type: "about:blank",
      title: "Page not found",
      status: 404,
    });
    const page = await (await a.request("/nowhere")).text();
    expect(page).toContain("Page not found");
    expect(page).not.toContain("<script");
  });
});
