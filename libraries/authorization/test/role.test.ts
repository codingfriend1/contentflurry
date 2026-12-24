import { describe, expect, it } from "vitest";
import { asksToConfirm, beyond, may, role, type Table } from "../src/index.ts";

const posts: Table = { fields: { title: { kind: "text" }, size: { kind: "number" } } };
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
  });
});

describe("giving a role", () => {
  const editor = [
    { can: ["see", "write"], tables: ["posts"], fields: ["all"], whose: "any", if: true },
  ] as const;
  const mail = {
    can: ["do"],
    abilities: ["mail.send"],
    limits: { to: "self", most: [{ count: 5, per: "day", each: "person" }] },
  } as const;

  it("is only what the giver holds already", () => {
    const own = {
      can: ["see", "write"],
      tables: ["posts"],
      fields: ["all"],
      whose: "own",
      if: true,
    } as const;
    expect(beyond(editor, [own])).toBeNull();
    const deleting = { ...own, can: ["delete"] } as const;
    expect(beyond(editor, [deleting])).toEqual(deleting);
    const pages = { ...own, tables: ["pages"] } as const;
    expect(beyond(editor, [pages])).toEqual(pages);
    // Publishing is named, so `all` fields never give it.
    const publishing = { ...own, fields: ["published"] } as const;
    expect(beyond(editor, [publishing])).toEqual(publishing);
  });

  it("asks no less than the giver is asked", () => {
    const asking = { ...editor[0], can: ["write"], needsApproval: true } as const;
    expect(beyond([asking], [editor[0]])).toEqual(editor[0]);
    expect(beyond(editor, [asking])).toBeNull();
  });

  it("gives abilities with limits as tight as the giver's", () => {
    const owner = { can: ["do"], abilities: ["all"], limits: {} } as const;
    expect(beyond([owner], [mail])).toBeNull();
    expect(beyond([mail], [mail])).toBeNull();
    const more = { ...mail, limits: { ...mail.limits, most: "any" } } as const;
    expect(beyond([mail], [more])).toEqual(more);
    const other = { ...mail, abilities: ["backups.restore"] } as const;
    expect(beyond([mail], [other])).toEqual(other);
    expect(beyond([mail], [owner])).toEqual(owner);
  });
});
