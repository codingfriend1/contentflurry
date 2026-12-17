import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownerPrincipal } from "@contentflurry/admin";
import { createLogger, markdownToDoc, readEnv } from "@contentflurry/core";
import { testPlugin } from "@contentflurry/plugins";
import { describe, expect, it } from "vitest";
import { books } from "../../../plugins/bible-verses/books.ts";
import { referencesIn } from "../../../plugins/bible-verses/references.ts";
import { createSite } from "../src/index.ts";

const folder = fileURLToPath(new URL("../../../plugins/bible-verses", import.meta.url));

/** The service, with words of our own: "Word 16 of JHN 3", and so on. */
const chapter = (path: string) => {
  const [, , , book, file = ""] = path.split("/");
  const n = Number.parseInt(file, 10);
  return {
    chapter: {
      content: [
        { type: "heading", content: ["A heading"] },
        ...Array.from({ length: 40 }, (_, i) => ({
          type: "verse",
          number: i + 1,
          content: [
            { text: "Of David.", descriptive: true },
            `Word ${i + 1}`,
            { noteId: 4 },
            { lineBreak: true },
            { text: `of ${book} ${n}`, poem: 1 },
            ".",
          ],
        })),
      ],
    },
  };
};

describe("references in a text", () => {
  const found = (text: string) =>
    referencesIn(text).map(({ words, book, spans }) => [
      words,
      ...spans.map(
        (s) => `${book.code} ${s.chapter}:${s.verse}-${s.toChapter}:${s.toVerse ?? "end"}`,
      ),
    ]);

  it("knows all the books", () => {
    expect(books).toHaveLength(66);
    expect(books.reduce((sum, b) => sum + b.chapters, 0)).toBe(1189);
  });

  it.each([
    ["See John 3:16.", [["John 3:16", "JHN 3:16-3:16"]]],
    ["(1 Cor. 13:4–7, 13)", [["1 Cor. 13:4–7, 13", "1CO 13:4-13:7", "1CO 13:13-13:13"]]],
    ["II Timothy 3:16 - 17", [["II Timothy 3:16 - 17", "2TI 3:16-3:17"]]],
    ["Rom 8:1-9:5", [["Rom 8:1-9:5", "ROM 8:1-9:5"]]],
    ["John 3:16; 4:1-2", [["John 3:16; 4:1-2", "JHN 3:16-3:16", "JHN 4:1-4:2"]]],
    [
      "John 3:16, 1 John 4:8; 2 Peter 1:3a",
      [
        ["John 3:16", "JHN 3:16-3:16"],
        ["1 John 4:8", "1JN 4:8-4:8"],
        ["2 Peter 1:3a", "2PE 1:3-1:3"],
      ],
    ],
    [
      "Psalm 23 and Jude 3",
      [
        ["Psalm 23", "PSA 23:1-23:end"],
        ["Jude 3", "JUD 1:3-1:3"],
      ],
    ],
    ["Song of Solomon 2:1, 20 people", [["Song of Solomon 2:1", "SNG 2:1-2:1"]]],
    // Not references, or not ones that exist.
    ["Mark 5 boxes, Ask Johnson 3:16, at 3:16, John 22:1, John 3:18-16, John 3:1-9:1", []],
  ])("%s", (text, expected) => {
    expect(found(text)).toEqual(expected);
  });
});

describe("the Bible verses plugin", () => {
  const texts = ["John 3:16 and John 3:16-17", "Psalm 23"];
  const two = "Romans 5:8; 6:23";

  it("says which chapters it needs, gets each once, and then has the verses", async () => {
    const p = await testPlugin(folder, { answer: ({ path }) => ({ body: chapter(path) }) });
    const first = (await p.call("find", { texts })) as { missing: string[] };
    expect(first).toEqual({ notes: [], missing: ["bsb-jhn-3", "bsb-psa-23"] });
    await p.call("load", first);
    await p.call("load", first);
    expect(await p.call("find", { texts: [two] })).toMatchObject({
      missing: ["bsb-rom-5", "bsb-rom-6"],
    });
    expect(p.requests().map((r) => r.path)).toEqual([
      "/api/BSB/JHN/3.json",
      "/api/BSB/PSA/23.json",
    ]);
    const { notes, missing } = (await p.call("find", { texts })) as {
      notes: { text: string }[];
      missing: string[];
    };
    expect(missing).toEqual([]);
    expect(notes[0]).toEqual({
      find: "John 3:16",
      title: "John 3:16 (BSB)",
      text: "Word 16 of JHN 3.",
      link: { href: "https://biblehub.com/bsb/john/3.htm", text: "Read John 3 on Bible Hub" },
    });
    expect(notes[1]?.text).toBe("16 Word 16 of JHN 3.\n17 Word 17 of JHN 3.");
    expect(notes[2]).toMatchObject({ title: "Psalm 23 (BSB)" });
  });

  it("uses the translation the owner chose, and tries again when the service is down", async () => {
    const p = await testPlugin(folder, {
      settings: { translation: "kjv", more: false },
      answer: ({ path }) => (path.includes("PSA") ? { status: 503 } : { body: chapter(path) }),
    });
    const { missing } = (await p.call("find", { texts })) as { missing: string[] };
    await expect(p.call("load", { missing })).rejects.toThrow(/answered 503/);
    expect(p.requests()[0]?.path).toBe("/api/eng_kjv/JHN/3.json");
    expect(await p.call("find", { texts })).toMatchObject({
      notes: [{ title: "John 3:16 (KJV)" }, {}],
      missing: ["kjv-psa-23"],
    });
  });

  it("opens verses on a page without a script, and only in text it may read", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-verses-"));
    writeFileSync(
      join(dir, "contentflurry.config.ts"),
      `export default { theme: "@contentflurry/theme-starter" };\n`,
    );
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
            body: JSON.stringify(chapter(new URL(url).pathname)),
          };
        },
      },
    );
    const owner = s.broker.principal(ownerPrincipal);
    await s.pluginVersions.add(owner, "bible-verses", []);
    s.broker.approvePlugin(
      owner,
      "bible-verses",
      s.plugins.status("bible-verses").plugin.info.permissions,
    );
    const publish = (slug: string, text: string, more = {}) =>
      s.broker.publish(
        owner,
        s.broker.createDraft(owner, "post", {
          title: slug,
          slug,
          body: markdownToDoc(text),
          ...more,
        }).id,
      );
    publish("love", "## John 3:16\n\nRead **John 3:16**, and [John 3:17](/x). John 3:16 again.");
    const look = async (path: string) => (await s.app.request(path)).text();
    expect(await look("/blog/love")).not.toContain("popovertarget");
    await s.runPluginJobs?.();
    const html = await look("/blog/love");
    expect(html).toMatch(
      /<button type="button" class="cf-note" popovertarget="(note-\d+-1)"><strong>John 3:16<\/strong><\/button><\/span><span id="\1"/,
    );
    expect(html.match(/popovertarget=/g)).toHaveLength(2);
    expect(html.match(/popover="auto"/g)).toHaveLength(1);
    expect(html).toContain("Word 16 of JHN 3.");
    expect(html).toMatch(/<h2 id="john-3-16">John 3:16<\/h2>/);
    // A page drawn again asks for nothing.
    publish("more", "John 3:18");
    expect(await look("/blog/more")).toContain("Word 18 of JHN 3.");
    await s.runPluginJobs?.();
    expect(asked).toHaveLength(1);
    // A draft, and a page for members only, aren't the plugin's to read.
    const draft = s.broker.createDraft(owner, "post", { title: "Draft", slug: "draft" });
    expect((await s.plugins.notes(draft, ["John 3:16"], true)).notes).toEqual([]);
    expect((await s.plugins.notes(draft, ["John 3:16"])).notes).toEqual([]);
    s.close();
  });
});
