import type { Abilities, AbilityPermission, Table } from "@contentflurry/authorization";
import { describe, expect, it } from "vitest";
import { problem } from "../src/access/permission-format.ts";

const posts: Table = { fields: { title: { kind: "text" }, size: { kind: "number" } } };
const types = { posts };

describe("a permission written the way a role keeps it", () => {
  it("names only what's there, and nothing reserved", () => {
    const world = { types, teams: {}, had: [], areas: { images: ["see"] }, reserved: ["people"] };
    const open = (tables: string[], can: string[] = ["see"]) =>
      problem({ can, tables, fields: ["all"], whose: "any", if: true } as never, world as never);
    expect(open(["posts"])).toBeNull();
    expect(open(["images"])).toBeNull();
    expect(open(["images"], ["delete"])).not.toBeNull();
    expect(open(["people"])).not.toBeNull();
    expect(open(["nothing"])).not.toBeNull();
  });

  it("follows one link, to one record, with a field that's there", () => {
    const comments: Table = {
      fields: {
        post: { kind: "reference", to: "posts" },
        tags: { kind: "reference", to: "tags", many: true },
      },
    };
    const open = { fields: { ...posts.fields, open: { kind: "boolean" } } };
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

  it("depends only on fields the site sets for whoever asks", () => {
    const people: Table = {
      fields: {
        plan: { kind: "choice", choices: { free: "Free", paid: "Paid" } },
        age: { kind: "number", self: true },
      },
    };
    const paid = { can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true };
    const asks = (asker: unknown) =>
      problem({ ...paid, asker } as never, { types, teams: [], people });
    expect(asks({ plan: "paid" })).toBeNull();
    expect(asks({ age: { $gte: 18 } })).toMatch(/can change their own age/);
    expect(asks({ height: 2 })).toMatch(/no field called height/);
    expect(asks({ plan: "gold" })).toMatch(/fits the field/);
    expect(asks({})).toMatch(/at least one field/);
  });

  it("asks for a passkey only before changing a field it opens", () => {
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
        { types, teams: [], had: [] },
      ),
    ).toMatch(/doesn't open/);
  });
});

describe("a permission for abilities", () => {
  const abilities: Abilities = {
    "mail.send": {
      says: "send email",
      takes: ["to", "for", "carries", "most", "when", "if", "confirm", "tell"],
      to: { self: true, audiences: ["subscribers"], records: ["order.customer"] },
      purposes: { signInHelp: "Sign-in help", postNews: "News about a post" },
      data: { signInCode: "A sign-in code", published: "What's published" },
      about: "orders",
    },
    "payments.refund": { says: "give refunds", takes: ["most", "confirm", "tell"] },
    "backups.restore": { says: "restore a backup", takes: ["confirm"], reserved: true },
  };
  const orders = {
    fields: { status: { kind: "choice", choices: { waiting: "Waiting", approved: "Approved" } } },
  };
  const world = { types: { orders }, teams: [], abilities };
  const helper: AbilityPermission = {
    can: ["do"],
    abilities: ["mail.send"],
    limits: {
      to: "self",
      for: ["signInHelp"],
      carries: ["signInCode"],
      most: [{ count: 20, per: "day", each: "person" }],
      when: "any",
      if: true,
      confirm: "none",
      tell: ["subject"],
    },
  };

  it("says why one can't be saved", () => {
    const why = (p: unknown) => problem(p as AbilityPermission, world);
    expect(why(helper)).toBeNull();
    const { tell: _, ...untold } = helper.limits;
    expect(why({ ...helper, limits: untold })).toBe("it has to say tell, even when that's any");
    expect(why({ ...helper, abilities: ["backups.restore"] })).toBe(
      "only the Owner and Manager can restore a backup",
    );
    expect(why({ ...helper, abilities: ["mail.send", "payments.refund"] })).toBe(
      "abilities that take different limits go in permissions of their own",
    );
    expect(why({ ...helper, limits: { ...helper.limits, for: ["spam"] } })).toBe(
      "there's no purpose called spam",
    );
    expect(why({ ...helper, limits: { ...helper.limits, to: { audience: ["everyone"] } } })).toBe(
      "there's no audience called everyone",
    );
    expect(why({ ...helper, limits: { ...helper.limits, if: { price: 3 } } })).toBe(
      "orders has no field called price",
    );
    expect(why({ ...helper, limits: { ...helper.limits, most: [{ count: 5, per: "day" }] } })).toBe(
      "a cap over time says whether it counts each person or the whole app",
    );
    expect(
      why({ ...helper, limits: { ...helper.limits, when: { hours: ["18:00", "08:00"] } } }),
    ).toBe("hours are a start and an end, such as 08:00 and 18:00");
  });
});
