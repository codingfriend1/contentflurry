import { expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const author: Principal = { id: "user:ann", kind: "user", name: "Ann", roles: ["author"] };

it("asks every kind of content and every collection the same way, as someone", async () => {
  const site = new Broker({ db: openDatabase(":memory:"), confirmChanges: false });
  site.principal(owner);
  site.principal(author);
  const { content } = site.asPerson(owner);
  const post = await content.posts.create({ title: "Hello", slug: "hello" });
  await content.posts.publish(post.id);
  expect((await content.posts.find({})).map((p) => p.title)).toEqual(["Hello"]);
  content.redirects.create({ fromPath: "/old", locale: "en", toPath: "/hello", status: 301 });
  expect(content.redirects.find({}).map((r) => r.toPath)).toEqual(["/hello"]);
  // An author's roles decide for them, whoever asks.
  await expect(site.asPerson(author).content.posts.remove(post.id)).rejects.toThrow();
  expect(() => site.asPerson(author).content.redirects.find({})).toThrow();
});
