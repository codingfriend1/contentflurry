import { compileModule } from "@contentflurry/render";
import { describe, expect, it } from "vitest";
import { inferPermissions } from "../src/infer.ts";

const live = JSON.stringify({ published: true });

/** What one handler needs, in short: what it can, on what, which fields and which items. */
const needs = (body: string, more = "") => {
  const code = `import { definePlugin } from "@contentflurry/plugin-sdk";
${more}
export default definePlugin({
  name: "probe", version: "1.0.0", description: "x",
  actions: { run: async ({ doc, content, people, user, media, groups, insights, options, req }) => { ${body} } },
});`;
  const { permissions, doc, unclear } = inferPermissions([compileModule(code, "plugin.tsx")]);
  const found: unknown[] = permissions.map(({ can, tables, fields, if: when }) =>
    [
      `${can} ${tables}`,
      fields && !fields.includes("all") ? `(${[...fields].sort()})` : "",
      when === undefined || JSON.stringify(when) === live ? "" : JSON.stringify(when),
    ]
      .filter(Boolean)
      .join(" "),
  );
  return [...found, ...(doc ? ["doc"] : []), ...(unclear ? [`unclear ${unclear}`] : [])];
};

describe("what a plugin needs, from its code", () => {
  it.each([
    ["nothing", "return 1;", []],
    ["all of what's live", "return content.posts.find();", ["see posts"]],
    [
      "what a plugin keeps, apart from the site's own of the same name",
      "await content.recipes.find(); return content.plugins.cooked.recipes.find();",
      ["see recipes", "see plugins.cooked.recipes"],
    ],
    [
      "what a plugin keeps, however it's written",
      "const { plugins: { cooked } } = content; const { shop } = content.plugins; await cooked.recipe.create({ title: req.form().title }); return shop.order.find({ fields: { total: true } });",
      ["create plugins.cooked.recipe (title)", "see plugins.shop.order (total)"],
    ],
    [
      "a plugin nobody can tell by reading",
      "return content.plugins[req.form().name].recipe.find();",
      [expect.stringContaining("unclear")],
    ],
    [
      "some fields, and what it looks for or sorts by",
      "return content.posts.find({ fields: { title: true }, query: { featured: flag }, sort: { publishedAt: -1 } });",
      ["see posts (featured,publishedAt,title)"],
    ],
    [
      "only the items that always have something",
      'return content.posts.find({ query: { categories: { slug: "grace" } } });',
      ['see posts {"published":true,"categories":{"slug":"grace"}}'],
    ],
    [
      "what's the same each time, by its name",
      'const value = "grace"; return content.posts.find({ query: { categories: { slug: value } } });',
      ['see posts {"published":true,"categories":{"slug":"grace"}}'],
    ],
    [
      "only what the owner chose in a setting",
      "const { topic } = options; return content.posts.find({ query: { categories: { slug: topic }, rating: { $gte: options.least } } });",
      [
        'see posts {"published":true,"categories":{"slug":{"$option":"topic"}},"rating":{"$gte":{"$option":"least"}}}',
      ],
    ],
    [
      "all of them when a visitor chooses, or it's put together",
      'return content.posts.find({ query: { categories: { slug: req.query("x") }, title: options.a || "b" } });',
      ["see posts", "see posts.categories (slug)"],
    ],
    ["drafts", "return content.posts.find({ drafts: true });", ["see posts true"]],
    [
      "both to make and to change, for upsert",
      "await content.posts.upsert({ query: { slug: req.form().slug } }, { title: req.form().title });",
      ["see posts true", "create,write posts (slug,title)"],
    ],
    [
      "what items link to",
      "return content.posts.find({ fields: { title: true }, with: { tags: { fields: { name: true } } } });",
      ["see posts (title)", "see posts.tags (name)"],
    ],
    [
      "changes to some fields, when it doesn't use the answer",
      'await content.posts.update(id, { title: "x" });',
      ["write posts (title)"],
    ],
    ["going live", "await content.posts.publish(id);", ["write posts (published)"]],
    ["the order they're put in", "return content.posts.order();", ["see posts (order)"]],
    [
      "putting them in order",
      "await content.posts.reorder([a.id, b.id]);",
      ["write posts (order)"],
    ],
    ["earlier versions", "return content.posts.versions(id);", ["see posts true"]],
    ["one earlier version", "return content.posts.version(id, v);", ["see posts true"]],
    ["going back to an earlier version", "await content.posts.revert(id, v);", ["write posts"]],
    ["removing", "await content.posts.remove(id);", ["delete posts"]],
    [
      "an email to the owner, without seeing who that is",
      'await people.staff.find({ query: { role: "owner" } }).email({ subject: "a", text: "b" });',
      ["email owner"],
    ],
    ["who the members are", "return people.members.find();", ["see members"]],
    ["who's signed in", "return user.me?.name;", ["see me"]],
    ["signing someone up", "await user.subscribe(email);", ["create subscribers"]],
    ["images", 'await content.media.upload({ from: "a", path: "/b" });', ["create images"]],
    ["its groups, which need nothing", 'await groups.vip.add("a@example.com");', []],
    [
      "its own events, which need nothing",
      'await insights.record("hearts", { id: doc.id }); return [(await insights.get(doc.id)).hearts, await insights.find({ event: "hearts", by: "day" })];',
      [],
    ],
    ["another's events", 'return (await insights.get(doc.id))["a:hearts"];', ["see readers"]],
    [
      "another's events in groups",
      'return insights.find({ event: "a:hearts", by: "day" });',
      ["see readers"],
    ],
    ["how often pages are read", "return (await insights.get(doc.id)).views;", ["see readers"]],
    ["the page it's on", "return doc.title;", ["doc"]],
    ["only which page it's on", "return doc.id + doc.type;", []],
    [
      "the page it's on when it's a post",
      'return doc.type === "posts" && doc.title;',
      ["see posts"],
    ],
    [
      "a kind it picks while it runs",
      "return content[req.query('x')].find();",
      ["unclear content"],
    ],
  ])("finds %s", (_, body, wanted) => {
    expect(needs(body)).toEqual(wanted.length ? expect.arrayContaining(wanted) : []);
    expect(needs(body)).toHaveLength(wanted.length);
  });

  it("follows names into helpers, and isn't fooled by other things called the same", () => {
    expect(
      needs("return list({ content });", "const list = ({ content: c }) => c.pages.find();"),
    ).toEqual(["see pages"]);
    expect(needs("const { posts: p } = content; return p.find();")).toEqual(["see posts"]);
    expect(
      needs(
        "const inner = () => { const content = { posts: [] }; return content.posts.find((x) => x); }; return inner();",
      ),
    ).toEqual([]);
  });
});
