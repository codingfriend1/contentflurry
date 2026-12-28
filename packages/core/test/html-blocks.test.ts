import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PMNode } from "@contentflurry/text";
import { describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

describe("HTML blocks in documents", () => {
  const owner: Principal = { id: "u1", kind: "user", name: "Owner", roles: ["owner"] };
  const author: Principal = { id: "u2", kind: "user", name: "Author", roles: ["writer"] };
  const block = (html: string): PMNode => ({ type: "legacyHtml", attrs: { html } });
  const doc = (...content: PMNode[]): PMNode => ({ type: "doc", content });

  it("take permission to add or change, but not to keep, move or remove", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-html-"));
    const broker = new Broker({
      db: openDatabase(join(dir, "site.db")),
      mediaDir: join(dir, "media"),
      backupDir: join(dir, "backups"),
    });
    broker.principal(owner);
    broker.principal(author);
    const body = doc(block("<b>old</b>"));
    expect(() => broker.createDraft(author, "posts", { title: "a", slug: "a", body })).toThrow(
      expect.objectContaining({ code: "CF-AUTH001" }),
    );
    const post = broker.createDraft(author, "posts", { title: "a", slug: "a" });
    const byOwner = broker.updateDraft(owner, post.id, { body }, { baseVersionId: post.versionId });
    const text: PMNode = { type: "paragraph", content: [{ type: "text", text: "new" }] };
    const moved = broker.updateDraft(
      author,
      post.id,
      { body: doc(text, { type: "blockquote", content: [block("<b>old</b>")] }) },
      { baseVersionId: byOwner.versionId },
    );
    expect(() =>
      broker.updateDraft(
        author,
        post.id,
        { body: doc({ type: "blockquote", content: [block("<b>changed</b>")] }) },
        { baseVersionId: moved.versionId },
      ),
    ).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
    broker.updateDraft(author, post.id, { body: doc(text) }, { baseVersionId: moved.versionId });
  });
});
