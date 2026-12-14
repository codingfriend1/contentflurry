import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger, readEnv } from "@contentflurry/core";
import { expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const owner = { id: "user:owner", kind: "user", name: "Owner", role: "owner" } as const;

it("the editorial theme shows a site's books on the home page and the books page", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-books-"));
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default {
  theme: "@contentflurry/theme-editorial",
  types: {
    book: {
      kind: "collection",
      title: "title",
      fields: {
        title: { kind: "text", required: true }, slug: { kind: "slug", indexed: true }, tagline: { kind: "text" },
        description: { kind: "text", multiline: true }, link: { kind: "url" }, linkLabel: { kind: "text" },
        series: { kind: "reference", to: "category" }, order: { kind: "number", int: true },
      },
    },
  },
};\n`,
  );
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") });
  const { app, broker } = await createSite(dir, env, createLogger({ sink: () => {} }));
  const live = <T extends { id: string }>(d: T) => {
    broker.publish(owner, d.id);
    return d;
  };
  const series = live(
    broker.createDraft(owner, "category", { name: "Second book", slug: "second" }),
  );
  const other = live(broker.createDraft(owner, "category", { name: "Hope", slug: "hope" }));
  for (const [slug, categories] of [
    ["a", [series.id, other.id]],
    ["b", [series.id]],
    ["c", [other.id]],
  ] as const) {
    live(
      broker.createDraft(owner, "post", {
        title: slug,
        slug,
        categories: [...categories],
        publishedAt: "2026-01-01T00:00:00Z",
      }),
    );
  }
  live(
    broker.createDraft(owner, "book", {
      title: "Second <book>",
      slug: "second",
      series: series.id,
      order: 2,
      tagline: "A tagline",
      description: "First paragraph.\n\nSecond paragraph.",
      link: "https://shop.example/2",
      linkLabel: "Buy it",
    }),
  );
  live(
    broker.createDraft(owner, "book", {
      title: "First",
      slug: "first",
      order: 1,
      link: "https://shop.example/1",
    }),
  );
  broker.createDraft(owner, "book", { title: "Unpublished", slug: "draft" });
  live(broker.createDraft(owner, "page", { title: "Books", slug: "books" }));

  const home = await (await app.request("/")).text();
  const shelf = home.slice(home.indexOf('<div class="shelf">'));
  expect(shelf.indexOf("First")).toBeLessThan(shelf.indexOf("Second &lt;book"));
  expect(shelf).toContain('href="/category/second"');
  expect(shelf).toContain("2 chapters");
  expect(shelf).toContain('href="https://shop.example/1"');
  expect(home).not.toContain("Unpublished");
  // The book's chapters aren't listed again as a topic.
  const topics = home.slice(home.indexOf("Topics"), home.indexOf('<div class="shelf">'));
  expect(topics).toContain("Hope");
  expect(topics).not.toContain("Second book");

  const page = await (await app.request("/books")).text();
  expect(page).toContain('<p class="book-tagline">A tagline</p>');
  expect(page).toContain("<p>Second paragraph.</p>");
  expect(page).toContain(
    '<a class="button" href="https://shop.example/2" rel="noopener">Buy it →</a>',
  );
  expect(page).toContain('<a href="/category/second">Read the chapters here</a>');
});
