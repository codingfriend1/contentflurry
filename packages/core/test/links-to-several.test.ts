import { f, type } from "@contentflurry/schema";
import { expect, it } from "vitest";
import {
  Broker,
  builtInTypes,
  ContentService,
  openDatabase,
  type Principal,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

// A note can be about a post or a page, like a comment.
const types = {
  ...builtInTypes,
  posts: type.collection({
    ...builtInTypes.posts,
    fields: { ...builtInTypes.posts?.fields, open: f.boolean(), featured: f.boolean() },
  }),
  pages: type.collection({
    ...builtInTypes.pages,
    fields: { ...builtInTypes.pages?.fields, open: f.boolean() },
  }),
  notes: type.collection({
    drafts: true,
    fields: { title: f.text(), about: f.reference(["posts", "pages"]) },
  }),
};

const setUp = () => {
  const broker = new Broker({ db: openDatabase(":memory:"), types, confirmChanges: false });
  broker.principal(owner);
  // Notes are published, and only for who a role opens them to.
  broker.roles.setVisitors(owner, ["posts", "pages"]);
  const live = (type: string, data: Record<string, unknown>) => {
    const { id } = broker.createDraft(owner, type, data);
    broker.publish(owner, id);
    return id;
  };
  const post = live("posts", { title: "Soup", slug: "soup", open: true });
  const page = live("pages", { title: "About", slug: "about", open: false });
  live("notes", { title: "On soup", about: post });
  live("notes", { title: "On about", about: page });
  return { broker, post, page };
};

it("links to an item of any of its types, and finds it with `with`", async () => {
  const { broker } = setUp();
  const notes = new ContentService(broker, owner).client().notes;
  const found = await notes?.find({ with: { about: { fields: { title: true } } } });
  expect(found?.map((n) => [n.title, (n.about as { title?: string } | null)?.title])).toEqual(
    expect.arrayContaining([
      ["On soup", "Soup"],
      ["On about", "About"],
    ]),
  );
});

it("follows the link in a permission, whichever type the item is", () => {
  const { broker } = setUp();
  const role = broker.roles.create(owner, {
    name: "Note readers",
    permissions: [
      {
        can: ["see"],
        tables: ["notes"],
        fields: ["all"],
        whose: "any",
        if: { "about.open": true },
      },
    ],
  }).id;
  const token = broker.invites.create(owner, { name: "Reader", roles: [role] });
  const reader = broker.principal(broker.invites.accept(token, { name: "Reader" }).principal);
  expect(broker.find(reader, "notes", {}).map((d) => d.data.title)).toEqual(["On soup"]);
});

it("needs each type it links to to have a field a permission looks at", () => {
  const { broker } = setUp();
  expect(() =>
    broker.roles.create(owner, {
      name: "Wrong",
      permissions: [
        {
          can: ["see"],
          tables: ["notes"],
          fields: ["all"],
          whose: "any",
          if: { "about.featured": true },
        },
      ],
    }),
  ).toThrow(/pages has no field called featured/);
});
