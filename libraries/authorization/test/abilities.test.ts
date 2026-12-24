import { describe, expect, it } from "vitest";
import {
  type Abilities,
  type AbilityPermission,
  type Cap,
  capWords,
  decide,
  problem,
  type Use,
} from "../src/index.ts";

const abilities: Abilities = {
  "mail.send": {
    says: "send email",
    takes: ["to", "for", "carries", "most", "when", "if", "confirm", "tell"],
    to: { self: true, audiences: ["subscribers"], records: ["order.customer"] },
    purposes: { signInHelp: "Sign-in help", postNews: "News about a post", payment: "Payments" },
    data: { signInCode: "A sign-in code", published: "What's published" },
    about: "orders",
  },
  "payments.refund": {
    says: "give refunds",
    takes: ["most", "confirm", "tell"],
  },
  "backups.restore": { says: "restore a backup", takes: ["confirm"], reserved: true },
  "outside.request": {
    says: "ask another website something",
    takes: ["to", "most"],
    to: { addresses: true },
  },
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
const editor: AbilityPermission = {
  can: ["do"],
  abilities: ["mail.send"],
  limits: {
    to: { audience: ["subscribers"] },
    for: ["postNews"],
    carries: ["published"],
    most: [{ count: 1, per: "day", each: "app" }],
    when: { days: ["mon", "tue", "wed", "thu", "fri"], hours: ["08:00", "18:00"] },
    if: true,
    confirm: "passkey",
    tell: ["owner"],
  },
};
// A Wednesday, at noon in London.
const at = new Date("2027-01-06T12:00:00Z");
const deciding = (used = 0) => ({
  timeZone: "Europe/London",
  used: () => used,
  table: (name: string) => (name === "orders" ? orders : undefined),
});
const as = (...permissions: AbilityPermission[]) => ({ id: "ann", permissions });
const send = (use: Partial<Use>, ...permissions: AbilityPermission[]) =>
  decide(as(...permissions), "mail.send", { at, ...use }, deciding(), abilities);

describe("abilities", () => {
  it("lets each role send only what it's for", () => {
    const code = { to: { self: true }, for: "signInHelp", carries: ["signInCode"] } as const;
    const news = { to: { audience: "subscribers" }, for: "postNews", carries: ["published"] };
    expect(send(code, helper)).toEqual({
      ok: true,
      confirm: "none",
      tell: ["subject"],
      counted: true,
    });
    expect(send(news, helper)).toEqual({ ok: false, why: "it can only reach themselves" });
    expect(send(news, editor)).toEqual({
      ok: true,
      confirm: "passkey",
      tell: ["owner"],
      counted: true,
    });
    expect(send(code, editor)).toMatchObject({ ok: false });
    expect(send(code)).toEqual({ ok: false, why: "no role lets them send email" });
    // Roles only add: holding both, each use finds the one that fits.
    expect(send(code, editor, helper)).toMatchObject({ ok: true, confirm: "none" });
  });

  it("keeps to what it may carry, how much, and when", () => {
    const news = { to: { audience: "subscribers" }, for: "postNews" } as const;
    expect(send({ ...news, carries: ["signInCode"] }, editor)).toEqual({
      ok: false,
      why: "it can't carry signInCode",
    });
    expect(decide(as(editor), "mail.send", { at, ...news }, deciding(1), abilities)).toEqual({
      ok: false,
      why: "it's limited to 1 a day in all",
    });
    // Saturday, and Wednesday evening.
    for (const day of ["2027-01-09T12:00:00Z", "2027-01-06T19:00:00Z"])
      expect(send({ ...news, at: new Date(day) }, editor)).toMatchObject({ ok: false });
  });

  it("works only when the record it's about is as the role says", () => {
    const paid: AbilityPermission = {
      ...helper,
      limits: {
        ...helper.limits,
        to: { record: ["order.customer"] },
        for: ["payment"],
        carries: "any",
        if: { status: "approved" },
      },
    };
    const use = { to: { record: "order.customer" }, for: "payment" } as const;
    expect(send({ ...use, record: { data: { status: "approved" } } }, paid)).toMatchObject({
      ok: true,
    });
    expect(send({ ...use, record: { data: { status: "waiting" } } }, paid)).toMatchObject({
      ok: false,
    });
    // Not knowing the record is a no.
    expect(send(use, paid)).toMatchObject({ ok: false });
  });

  it("asks a second person above an amount", () => {
    const refunds: AbilityPermission = {
      can: ["do"],
      abilities: ["payments.refund"],
      limits: {
        most: [{ amount: 100, currency: "USD", per: "each" }],
        confirm: { secondPerson: true, above: { amount: 50, currency: "USD" } },
        tell: ["owner"],
      },
    };
    const refund = (amount: number, currency = "USD") =>
      decide(
        as(refunds),
        "payments.refund",
        { at, amount: { amount, currency } },
        deciding(),
        abilities,
      );
    expect(refund(30)).toMatchObject({ ok: true, confirm: "none" });
    expect(refund(80)).toMatchObject({ ok: true, confirm: "secondPerson" });
    expect(refund(120)).toEqual({ ok: false, why: "it's limited to 100 USD at a time" });
    expect(refund(30, "EUR")).toEqual({ ok: false, why: "its limit is in USD" });
  });

  it("reaches only the addresses it lists, and what's below them", () => {
    const calls: AbilityPermission = {
      can: ["do"],
      abilities: ["outside.request"],
      limits: { to: { addresses: ["https://api.example.com/v1"] }, most: "any" },
    };
    const call = (address: string) =>
      decide(as(calls), "outside.request", { at, to: { address } }, deciding(), abilities).ok;
    expect(call("https://api.example.com/v1/charges")).toBe(true);
    expect(call("https://api.example.com/v1")).toBe(true);
    expect(call("https://api.example.com/v10")).toBe(false);
    expect(call("https://api.example.com.evil.test/v1")).toBe(false);
    expect(call("https://user@api.example.com/v1")).toBe(false);
  });

  it("says why a permission for abilities can't be saved", () => {
    const why = (p: unknown) => problem(p as AbilityPermission, world);
    expect(why(helper)).toBeNull();
    expect(why(editor)).toBeNull();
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

  it("writes caps in words", () => {
    const words = (cap: Cap) => capWords(cap);
    expect(words({ count: 20, per: "day", each: "person" })).toBe("20 a day for each person");
    expect(words({ amount: 100, currency: "USD", per: "each" })).toBe("100 USD at a time");
    expect(words({ count: 3, per: "hour", each: "app" })).toBe("3 an hour in all");
  });
});
