import { describe, expect, it } from "vitest";
import {
  contentAsk,
  describePermission,
  type Risk,
  riskOf,
  riskOfAll,
  typesNamed,
  worstFirst,
} from "../src/index.ts";

const may = (can: string, more: object = {}) =>
  contentAsk({
    can: [can],
    tables: ["posts"],
    fields: ["all"],
    whose: "any",
    if: true,
    ...more,
  } as Parameters<typeof contentAsk>[0]);
const live = { if: { published: true } };

describe("how risky a permission is", () => {
  it.each<[string, Risk, string]>([
    ["reading what's live", "low", may("see", live)],
    ["reading the page it's on", "low", "doc"],
    ["reading drafts", "medium", may("see")],
    ["writing drafts", "medium", may("write")],
    ["putting them in order", "medium", may("write", { fields: ["order"] })],
    ["publishing", "high", may("write", { fields: ["published"] })],
    ["publishing what it made", "medium", may("write", { fields: ["published"], whose: "own" })],
    ["deleting anything", "high", may("delete")],
    ["deleting what it made", "medium", may("delete", { whose: "own" })],
    ["every member's address", "high", "people:read:members"],
    ["deleting members", "high", "people:remove:members"],
    ["writing to you", "low", "people:email:owner"],
    ["a service that gets nothing", "low", 'service:map:["maps.example.com","To draw maps"]'],
    [
      "a service that gets members",
      "high",
      'service:list:["list.example.com","To write to them","people:read:members"]',
    ],
    ["something nobody judged yet", "high", "brand-new:thing"],
  ])("%s is %s", (_, risk, ask) => {
    expect(riskOf(ask).risk).toBe(risk);
    expect(riskOf(ask).why).toMatch(/\.$/);
  });

  it("says that an order is live at once, and nothing about a draft", () => {
    const order = may("write", { fields: ["order"] });
    expect(describePermission(order)).toBe("Change the order of your posts, live at once");
    expect(riskOf(order).why).toContain("changes at once");
    expect(describePermission(may("write", { fields: ["title", "order"] }))).toBe(
      "Change the title and order of your posts, as a draft, and the order live at once",
    );
    // All fields are the order too, unless it can only change some of the posts.
    expect(describePermission(may("write"))).toBe(
      "Change drafts of your posts, and the order live at once",
    );
    expect(describePermission(may("write", { whose: "own" }))).not.toContain("live at once");
  });

  it("is high for what's private on this site", () => {
    const known = {
      fields: () => ["phone"],
      isPrivate: () => false,
      isSensitive: (_: string, field: string) => field === "phone",
    } as unknown as Parameters<typeof riskOf>[1];
    const phone = may("see", { ...live, fields: ["phone"] });
    expect(riskOf(phone).risk).toBe("low");
    expect(riskOf(phone, known).risk).toBe("high");
  });

  it("makes a plugin as risky as its worst, which comes first", () => {
    const asks = (["low", "high", "medium", "low"] as const).map((risk) => ({ risk }));
    expect(worstFirst(asks).map((a) => a.risk)).toEqual(["high", "medium", "low", "low"]);
    expect(riskOfAll(asks)).toBe("high");
    expect(riskOfAll([])).toBe("low");
  });

  it("knows which kinds of content are named", () => {
    expect(typesNamed([may("see"), "event:content.published:post", "doc"])).toEqual([
      "posts",
      "post",
    ]);
  });
});
