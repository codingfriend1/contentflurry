import { describe, expect, it } from "vitest";
// @ts-expect-error The demo is plain JavaScript, because some hosts won't run TypeScript.
import { isBlocked, limits, smallEnough } from "../../../examples/demo/sandbox.mjs";

describe("a visitor's copy of the demo", () => {
  it("keeps what's off turned off, however the address is written", () => {
    for (const path of [
      "/admin/media/upload",
      "/admin/media/%75pload",
      "/%61dmin/people",
      "/admin/staff",
      "/admin/staff/invite",
      "/admin/subscribers/import",
      "/admin/%",
      "/api/v1/content",
      "/mcp",
      "/%6dcp",
    ])
      expect(isBlocked(path), path).toBe(true);
    for (const path of ["/", "/admin", "/admin/media", "/admin/subscribers", "/admin/edit/1"])
      expect(isBlocked(path), path).toBe(false);
  });

  it("takes small requests whole, and no large ones, also when they don't say how long they are", async () => {
    const post = (size: number) =>
      new Request("http://localhost/admin/save", {
        method: "POST",
        body: new Blob(["x".repeat(size)]).stream(),
        duplex: "half",
      } as RequestInit);
    expect(await (await smallEnough(post(500))).text()).toBe("x".repeat(500));
    expect(await smallEnough(post(limits.maxBodyBytes + 1))).toBeNull();
    const get = new Request("http://localhost/admin");
    expect(await smallEnough(get)).toBe(get);
  });
});
