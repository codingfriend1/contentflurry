import { describe, expect, it } from "vitest";
import { ContentFlurryError, errorCodes } from "../src/index.ts";

describe("ContentFlurryError", () => {
  it("fills message and fix from the registry", () => {
    const err = new ContentFlurryError("CF-ENV001", { name: "X", reason: "bad" });
    expect(err.code).toBe("CF-ENV001");
    expect(err.message).toBe("Environment variable X is invalid: bad");
    expect(err.fix).toContain("Set X");
    expect(err.toJSON()).toEqual({ code: "CF-ENV001", message: err.message, fix: err.fix });
  });

  it("every registered code has the CF-<area><number> shape, a message and a fix", () => {
    for (const [code, entry] of Object.entries(errorCodes)) {
      expect(code).toMatch(/^CF-[A-Z]{3,4}\d{3}$/);
      expect(entry.message.length).toBeGreaterThan(0);
      expect(entry.fix.length).toBeGreaterThan(0);
    }
  });
});
