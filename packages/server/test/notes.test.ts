import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, markdownToDoc, readEnv } from "@contentflurry/core";
import { testPlugin } from "@contentflurry/plugins";
import { describe, expect, it, vi } from "vitest";
import { createSite } from "../src/index.ts";

/** Explains cooking terms, with what a dictionary says. It's the one in the guide to plugins. */
const terms = `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "terms", version: "1.0.0", description: "Explains cooking terms.",
  permissions: [{ can: ["see"], tables: ["posts"] }],
  services: { dictionary: { host: "words.example.com", why: "look up what a term means" } },
  types: { terms_word: type.collection({ title: "title", fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    meaning: f.text({ required: true }),
  } }) },
  notes: {
    find: async ({ texts, content }) => {
      const notes = [];
      const missing = [];
      for (const term of ["roux", "braise"]) {
        if (!texts.some((text) => text.includes(term))) continue;
        const word = await content.terms_word.get({ query: { slug: term } });
        if (word) notes.push({ find: term, title: term, text: word.meaning });
        else missing.push(term);
      }
      return { notes, missing };
    },
    prepare: async ({ missing, services, content }) => {
      for (const term of missing) {
        const answer = await services.fetch("dictionary", "/words/" + term);
        if (!answer.ok) throw new Error("The dictionary answered " + answer.status + ".");
        const { meaning } = answer.json();
        const word = await content.terms_word.create({ title: term, slug: term, meaning });
        await content.terms_word.publish(word.id);
      }
    },
  },
});
`;
const meaningOf = (path: string) => ({ meaning: `What ${path.split("/").at(-1)} means` });

function newSite(): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-notes-"));
  mkdirSync(join(dir, "plugins/terms"), { recursive: true });
  writeFileSync(join(dir, "plugins/terms/plugin.ts"), terms);
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    `export default { theme: "@contentflurry/theme-starter", plugins: ["./plugins/terms"] };\n`,
  );
  return dir;
}

describe("notes on words in the text", () => {
  it("says what's missing, looks it up, and tries again when the service is down", async () => {
    let down = true;
    const p = await testPlugin(join(newSite(), "plugins/terms"), {
      answer: ({ path }) => (down ? { status: 503 } : { body: meaningOf(path) }),
    });
    const texts = ["Start with a roux."];
    const first = (await p.call("notes/find", { texts })) as { missing: string[] };
    expect(first).toEqual({ notes: [], missing: ["roux"] });
    await expect(p.call("notes/prepare", { missing: first.missing })).rejects.toThrow(
      /answered 503/,
    );
    down = false;
    await p.call("notes/prepare", { missing: first.missing });
    expect(await p.call("notes/find", { texts })).toEqual({
      notes: [{ find: "roux", title: "roux", text: "What roux means" }],
      missing: [],
    });
  });

  it("opens them on a page without a script, and only in text it may read", async () => {
    const dir = newSite();
    const asked: string[] = [];
    const s = await createSite(
      dir,
      readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
      createLogger({ sink: () => {} }),
      {
        requestOutside: async (url) => {
          asked.push(url);
          return {
            status: 200,
            headers: {},
            body: JSON.stringify(meaningOf(new URL(url).pathname)),
          };
        },
      },
    );
    const owner = s.broker.principal(ownerPrincipal);
    s.broker.plugins.approve(owner, "terms", s.plugins.status("terms").plugin.info.permissions);
    const publish = (slug: string, text: string, more = {}) =>
      s.broker.publish(
        owner,
        s.broker.createDraft(owner, "posts", {
          title: slug,
          slug,
          body: markdownToDoc(text),
          ...more,
        }).id,
      );
    publish("love", "## Roux or roux\n\nMake a **roux**, and [braise](/x). The roux again.");
    const look = async (path: string) => (await s.app.request(path)).text();
    expect(await look("/blog/love")).not.toContain("popovertarget");
    await s.runPluginJobs?.();
    const html = await look("/blog/love");
    expect(html).toMatch(
      /<button type="button" class="cf-note" popovertarget="(note-\d+-1)"><strong>roux<\/strong><\/button><\/span><span id="\1"/,
    );
    expect(html.match(/popovertarget=/g)).toHaveLength(2);
    expect(html.match(/popover="auto"/g)).toHaveLength(1);
    expect(html).toContain("What roux means");
    expect(html).toMatch(/<h2 id="roux-or-roux">Roux or roux<\/h2>/);
    // A page drawn again asks for nothing.
    publish("more", "Another roux");
    expect(await look("/blog/more")).toContain("What roux means");
    await s.runPluginJobs?.();
    expect(asked).toHaveLength(1);
    // A busy moment leaves notes out of one answer, not out of the page from then on.
    publish("busy", "One more roux");
    const host = s.plugins as unknown as { call(): Promise<unknown> };
    vi.spyOn(host, "call").mockRejectedValueOnce(new Error("took too long"));
    expect(await look("/blog/busy")).not.toContain("What roux means");
    expect(await look("/blog/busy")).toContain("What roux means");
    // A draft, and a page for members only, aren't the plugin's to read.
    const draft = s.broker.createDraft(owner, "posts", { title: "Draft", slug: "draft" });
    expect((await s.plugins.notes.find(draft, ["roux"], true)).notes).toEqual([]);
    expect((await s.plugins.notes.find(draft, ["roux"])).notes).toEqual([]);
    s.close();
  });
});
