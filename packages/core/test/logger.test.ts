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
});
