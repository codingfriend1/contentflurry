import { describe, expect, it } from "vitest";
import { defineErrors } from "../src/index.ts";

const { AppError, isAppError, toProblem } = defineErrors({
  name: "ShopError",
  docs: (code) => `https://shop.example/errors#${code}`,
  codes: {
    "SHOP-001": { status: 404, message: "No {item} is left.", fix: "Choose another {item}." },
    "SHOP-002": { message: "That basket is empty.", fix: "Add something first." },
  },
});

describe("defineErrors", () => {
  it("fills the message and the fix, and keeps the status beside them", () => {
    const err = new AppError("SHOP-001", { item: "soup" });
    expect(err).toMatchObject({ name: "ShopError", code: "SHOP-001", status: 404 });
    expect(err.message).toBe("No soup is left.");
    expect(err.fix).toBe("Choose another soup.");
    expect(new AppError("SHOP-002").status).toBe(400);
  });

  it("knows its own errors, by whole code or by the start of one", () => {
    expect(isAppError(new AppError("SHOP-002"))).toBe(true);
    expect(isAppError(new AppError("SHOP-002"), "SHOP-00")).toBe(true);
    expect(isAppError(new AppError("SHOP-002"), "SHOP-001")).toBe(false);
    expect(isAppError(new Error("No soup is left."))).toBe(false);
  });

  it("answers a known error with its words, and anything else without them", () => {
    expect(toProblem(new AppError("SHOP-001", { item: "soup" }))).toEqual({
      type: "https://shop.example/errors#SHOP-001",
      title: "Page not found",
      status: 404,
      detail: "No soup is left.",
      code: "SHOP-001",
      fix: "Choose another soup.",
    });
    const unknown = toProblem(new Error("password=hunter2"), "ab12");
    expect(unknown.status).toBe(500);
    expect(unknown.reference).toBe("ab12");
    expect(JSON.stringify(unknown)).not.toContain("hunter2");
  });
});
