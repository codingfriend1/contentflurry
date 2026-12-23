import { describe, expect, it } from "vitest";
import { may, problem, role, type Table } from "../src/index.ts";

const posts: Table = { fields: { title: { kind: "text" }, size: { kind: "number" } } };
const types = { posts };
const writer = role("Writer", [
  { can: ["see", "write"], tables: ["posts"], fields: ["all"], whose: "own", if: true },
]);
const who = (id: string) => ({ id, permissions: writer.permissions });

describe("a role", () => {
  it("opens only what a permission names", () => {
    expect(may(who("ann"), "write", "posts", { by: ["ann"] }, posts)).toBe(true);
    expect(may(who("ann"), "write", "posts", { by: ["bo"] }, posts)).toBe(false);
    expect(may(who("ann"), "delete", "posts", { by: ["ann"] }, posts)).toBe(false);
  });

  it("can't name what's reserved, or a table that isn't there", () => {
    const world = { types, teams: {}, had: [], areas: { images: ["see"] }, reserved: ["people"] };
    const open = (tables: string[], can: string[] = ["see"]) =>
      problem({ can, tables, fields: ["all"], whose: "any", if: true } as never, world as never);
    expect(open(["posts"])).toBeNull();
    expect(open(["images"])).toBeNull();
    expect(open(["images"], ["delete"])).not.toBeNull();
    expect(open(["people"])).not.toBeNull();
    expect(open(["nothing"])).not.toBeNull();
  });
});
