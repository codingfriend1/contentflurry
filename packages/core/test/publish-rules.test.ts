import { describe, expect, it } from "vitest";
import { Broker, markdownToDoc, openDatabase, type Principal, toProblem } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", role: "owner" };
const editor: Principal = { id: "user:e", kind: "user", name: "E", role: "editor" };
const claude: Principal = { id: "agent:c", kind: "agent", name: "Claude", grants: ["*"] };

function site(rules: Record<string, string[]> = {}) {
  let now = new Date("2026-12-15T12:00:00Z");
  const broker = new Broker({
    db: openDatabase(":memory:"),
    clock: () => now,
    siteUrl: "https://garden.example",
    confirmChanges: false,
  });
  broker.setPublishRules(owner, rules);
  const draft = (data: Record<string, unknown>, type = "post") =>
    broker.createDraft(owner, type, { title: "Garlic", slug: "garlic", ...data });
  const fixes = (id: string) => broker.unmetRules(owner, id).map((u) => u.fix);
  return { broker, draft, fixes, at: (d: string) => (now = new Date(d)) };
}

describe("rules before publishing", () => {
  it("stops everyone, the owner too, until it's right or the rule is off", () => {
    const { broker, draft } = site({ post: ["filled:cover", "filled:excerpt"] });
    const { id, versionId } = draft({ excerpt: "  " });
    for (const p of [owner, editor, claude])
      for (const anyway of [false, true])
        expect(() => broker.publish(p, id, { anyway })).toThrow(
          /“Garlic” can't be published yet. Fill in “Excerpt”. Fill in “Cover”./,
        );
    try {
      broker.publish(owner, id);
    } catch (err) {
      expect(toProblem(err)).toMatchObject({ status: 409, code: "CF-DOC012" });
    }
    broker.setPublishRules(owner, { post: ["filled:excerpt"] });
    broker.updateDraft(owner, id, { excerpt: "All about it" }, { baseVersionId: versionId });
    expect(broker.publish(owner, id).publishedVersionId).not.toBeNull();
    expect(JSON.stringify(broker.activity(owner))).toContain("no longer has to have: filled:cover");
  });

  it("only counts for the kind it's set for, and never for taking something down", () => {
    const { broker, draft } = site();
    const post = broker.publish(owner, draft({}).id);
    broker.setPublishRules(owner, { post: ["filled:excerpt"] });
    broker.publish(owner, draft({}, "page").id);
    broker.unpublish(owner, post.id);
  });

  it("checks pictures, links, headings, the title and the summary", () => {
    const { broker, draft, fixes } = site({
      post: ["pictures", "links", "headings", "title", "summary"],
    });
    const body = markdownToDoc(
      "#### Deep\n\n![](/media/1/a.webp) [x](/gone) [self](https://garden.example/blog/garlic) [out](https://other.example/x)",
    );
    const { id } = draft({ title: "A".repeat(80), body });
    expect(fixes(id)).toEqual([
      "A level 4 heading comes first. Make it level 2.",
      "Describe the picture /media/1/a.webp in “Body”.",
      "The link to /gone doesn't open a page. Correct it, or publish that page first.",
      "The title has 80 letters. Shorten it, or add a shorter one for search results.",
      "Write a summary of one or two sentences.",
    ]);
    broker.setPublishRules(owner, { post: ["links"] });
    expect(fixes(id)).toHaveLength(1);
    broker.publish(owner, draft({ slug: "gone" }, "page").id);
    broker.publish(owner, id);
  });

  it("sees text that has only a picture as filled in, and blank lines as empty", () => {
    const { draft, fixes } = site({ post: ["filled:body"] });
    expect(fixes(draft({ body: markdownToDoc("![](/media/1/a.webp)") }).id)).toEqual([]);
    const blank = { type: "doc", content: [{ type: "paragraph" }] };
    expect(fixes(draft({ slug: "b", body: blank }).id)).toEqual(["Fill in “Body”."]);
  });

  it("keeps a scheduled post as a draft and says why", () => {
    const { broker, draft, at } = site({ post: ["summary"] });
    const { id } = draft({});
    broker.schedulePublish(owner, id, new Date("2026-12-15T13:00:00Z"));
    at("2026-12-15T13:01:00Z");
    expect(broker.publishDue()).toMatchObject([{ published: false }]);
    expect(broker.missedSchedules(owner)[0]?.why).toContain("Write a summary");
  });

  it("are chosen only by people who manage the site, and only where they make sense", () => {
    const { broker } = site();
    for (const p of [editor, claude])
      expect(() => broker.setPublishRules(p, { post: ["links"] })).toThrow(/manage the site/);
    broker.setPublishRules(owner, { post: ["filled:title", "filled:nope", "x"], site: ["links"] });
    expect(broker.publishRules()).toEqual({});
  });
});
