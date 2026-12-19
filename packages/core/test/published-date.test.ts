import { expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };

function site() {
  const db = openDatabase(":memory:");
  let now = Date.parse("2026-12-14T10:00:00Z");
  const broker = new Broker({ db, clock: () => new Date(now) });
  const draft = (slug: string, data = {}) =>
    broker.createDraft(owner, "posts", { title: slug, slug, ...data });
  return { db, broker, draft, nextDay: () => (now += 86_400_000) };
}

it("dates a post when it goes live, and keeps that date from then on", () => {
  const { broker, draft, nextDay } = site();
  const post = draft("garlic");
  nextDay();
  const live = broker.publish(owner, post.id);
  expect(live.data.publishedAt).toBe("2026-12-15T10:00:00.000Z");
  nextDay();
  broker.updateDraft(
    owner,
    post.id,
    { title: "Garlic", publishedAt: null },
    { baseVersionId: live.versionId },
  );
  expect(broker.publish(owner, post.id).data).toMatchObject({
    title: "Garlic",
    publishedAt: "2026-12-15T10:00:00.000Z",
  });
});

it("keeps a date someone chose", () => {
  const { broker, draft } = site();
  const chosen = "2020-05-01T00:00:00.000Z";
  const { id } = draft("old", { publishedAt: chosen });
  expect(broker.publish(owner, id).data.publishedAt).toBe(chosen);
});

it("lists the newest first, also what went live before dates were filled in", () => {
  const { db, broker, draft, nextDay } = site();
  for (const slug of ["first", "second", "third"]) {
    broker.publish(owner, draft(slug).id);
    nextDay();
  }
  db.exec("UPDATE versions SET data = json_remove(data, '$.publishedAt')");
  broker.publish(owner, draft("fourth").id);
  const list = (way: "asc" | "desc") =>
    broker.query(owner, "posts", { orderBy: ["publishedAt", way] }).map((d) => d.data.slug);
  expect(list("desc")).toEqual(["fourth", "third", "second", "first"]);
  expect(list("asc")).toEqual(["first", "second", "third", "fourth"]);
});
