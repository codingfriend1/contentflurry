import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Broker, openDatabase } from "../src/index.ts";

const owner = { id: "o", kind: "user", name: "Owner", role: "owner" } as const;

it("settles images from before they could be private, and follows another program's changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "cf-media-"));
  const open = () =>
    new Broker({ db: openDatabase(join(dir, "site.db")), mediaDir: join(dir, "media") });
  const first = open();
  const add = (n: number) =>
    first.addMedia(owner, {
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, n]),
      filename: `${n}.jpg`,
    }).id;
  const [live, draft, unused, redirected] = [add(1), add(2), add(3), add(4)];
  const post = (slug: string, id: string) =>
    first.createDraft(owner, "post", { title: slug, slug, cover: id });
  first.publish(owner, post("a", live).id);
  const waiting = post("b", draft);
  first.setRedirect(owner, "/old.jpg", first.media(owner, redirected).url);
  expect([live, draft, unused, redirected].map((id) => first.mediaIsPublic(id))).toEqual([
    true,
    false,
    false,
    true,
  ]);

  openDatabase(join(dir, "site.db")).exec("UPDATE media SET open = NULL");
  const upgraded = open();
  // One nothing uses stays open, because an email or a theme may link to it.
  expect([live, draft, unused, redirected].map((id) => upgraded.mediaIsPublic(id))).toEqual([
    true,
    false,
    true,
    true,
  ]);

  // Claude's connection is another program with the same database.
  first.publish(owner, waiting.id);
  expect(upgraded.mediaIsPublic(draft)).toBe(true);
});
