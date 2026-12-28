import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Broker, openDatabase } from "../src/index.ts";

const owner = { id: "o", kind: "user", name: "Owner", roles: ["owner"] } as const;

it("opens a PDF only while a live page links to it", () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-media-"));
  const broker = new Broker({ db: openDatabase(":memory:"), mediaDir: join(dir, "media") });
  const pdf = broker.images.create(owner, {
    bytes: new TextEncoder().encode("%PDF-1.7"),
    filename: "notes.pdf",
    pdfs: true,
  });
  const link = { type: "link", attrs: { href: pdf.url } };
  const text = { type: "text", text: "The notes", marks: [link] };
  const body = { type: "doc", content: [{ type: "paragraph", content: [text] }] };
  const { id } = broker.createDraft(owner, "posts", { title: "Notes", slug: "notes", body });
  expect(broker.images.isPublic(pdf.id)).toBe(false);
  broker.publish(owner, id);
  expect(broker.images.isPublic(pdf.id)).toBe(true);
  expect(broker.images.uses(owner, pdf.id)).toMatchObject([{ id, live: true }]);
  broker.unpublish(owner, id);
  expect(broker.images.isPublic(pdf.id)).toBe(false);
});

it("opens an image only once a live page shows it, and follows another program's changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-media-"));
  const open = () =>
    new Broker({ db: openDatabase(join(dir, "site.db")), mediaDir: join(dir, "media") });
  const first = open();
  const add = (n: number) =>
    first.images.create(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, n]),
      filename: `${n}.jpg`,
    }).id;
  const [live, draft, unused, redirected] = [add(1), add(2), add(3), add(4)];
  const post = (slug: string, id: string) =>
    first.createDraft(owner, "posts", { title: slug, slug, cover: id });
  first.publish(owner, post("a", live).id);
  const waiting = post("b", draft);
  first.redirects.save(owner, "/old.jpg", first.images.get(owner, redirected)?.url ?? "");
  expect([live, draft, unused, redirected].map((id) => first.images.isPublic(id))).toEqual([
    true,
    false,
    false,
    true,
  ]);

  // Claude's connection is another program with the same database.
  const second = open();
  expect(second.images.isPublic(draft)).toBe(false);
  first.publish(owner, waiting.id);
  expect(second.images.isPublic(draft)).toBe(true);
});
