import { describe, expect, it } from "vitest";
import { asksToConfirm, may, problem, role, type Table } from "../src/index.ts";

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

  it("can depend on one field of a record it links to", () => {
    const comments: Table = {
      fields: {
        post: { kind: "reference", to: "posts" },
        tags: { kind: "reference", to: "tags", many: true },
      },
    };
    const open = { fields: { ...posts.fields, open: { kind: "boolean" } } };
    const commenter = {
      id: "ann",
      permissions: [
        { can: ["create"], tables: ["comments"], whose: "any", if: { "post.open": true } },
      ] as const,
    };
    const onPost = (data: Record<string, unknown> | undefined) => ({
      data: { post: "p1" },
      linked: (field: string) => (field === "post" && data ? { data, def: open } : undefined),
    });
    expect(may(commenter, "create", "comments", onPost({ open: true }), comments)).toBe(true);
    expect(may(commenter, "create", "comments", onPost({ open: false }), comments)).toBe(false);
    expect(may(commenter, "create", "comments", onPost(undefined), comments)).toBe(false);

    const world = { types: { posts: open, comments }, teams: [] };
    const asks = (name: string, value: unknown = true) =>
      problem(
        { can: ["create"], tables: ["comments"], whose: "any", if: { [name]: value } } as never,
        world,
      );
    expect(asks("post.open")).toBeNull();
    expect(asks("post.open", "yes")).toMatch(/fits the field/);
    expect(asks("post.nothing")).toMatch(/posts has no field called nothing/);
    expect(asks("tags.name")).toMatch(/links to several/);
    expect(asks("post.author.name")).toMatch(/one link/);
  });

  it("can depend on fields the site sets for whoever asks, never ones they change themselves", () => {
    const people: Table = {
      fields: {
        plan: { kind: "choice", choices: { free: "Free", paid: "Paid" } },
        age: { kind: "number", self: true },
      },
    };
    const paid = [
      {
        can: ["see"],
        tables: ["posts"],
        fields: ["all"],
        whose: "any",
        if: true,
        asker: { plan: "paid" },
      },
    ] as const;
    const as = (fields?: Record<string, unknown>) => ({
      id: "ann",
      permissions: paid,
      ...(fields ? { fields } : {}),
      people,
    });
    expect(may(as({ plan: "paid" }), "see", "posts", {}, posts)).toBe(true);
    expect(may(as({ plan: "free" }), "see", "posts", {}, posts)).toBe(false);
    expect(may(as(), "see", "posts", {}, posts)).toBe(false);
    // A field that became one they can change no longer opens anything.
    const grown = [{ ...paid[0], asker: { age: { $gte: 18 } } }] as const;
    expect(
      may(
        { id: "ann", permissions: grown, fields: { age: 30 }, people },
        "see",
        "posts",
        {},
        posts,
      ),
    ).toBe(false);

    const world = { types, teams: [], people };
    const asks = (asker: unknown) => problem({ ...paid[0], asker } as never, world);
    expect(asks({ plan: "paid" })).toBeNull();
    expect(asks({ age: { $gte: 18 } })).toMatch(/can change their own age/);
    expect(asks({ height: 2 })).toMatch(/no field called height/);
    expect(asks({ plan: "gold" })).toMatch(/fits the field/);
    expect(asks({})).toMatch(/at least one field/);
  });

  it("asks for a passkey only when every permission that opens it does", () => {
    const sizes = role("Sizes", [
      {
        can: ["write"],
        tables: ["posts"],
        fields: ["all"],
        whose: "own",
        if: true,
        confirm: ["size"],
      },
    ]);
    const asker = { id: "ann", permissions: sizes.permissions };
    const mine = { by: ["ann"] };
    expect(asksToConfirm(asker, "write", "posts", mine, posts, ["size"])).toBe(true);
    expect(asksToConfirm(asker, "write", "posts", mine, posts, ["title"])).toBe(false);
    const both = { id: "ann", permissions: [...sizes.permissions, ...writer.permissions] };
    expect(asksToConfirm(both, "write", "posts", mine, posts, ["size"])).toBe(false);
    const world = { types, teams: [], had: [] };
    expect(
      problem(
        {
          can: ["write"],
          tables: ["posts"],
          fields: ["title"],
          whose: "own",
          if: true,
          confirm: ["size"],
        },
        world,
      ),
    ).toMatch(/doesn't open/);
  });
});
