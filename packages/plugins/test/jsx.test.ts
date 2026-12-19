import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlugin, testPlugin } from "../src/index.ts";

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-jsx-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const plugin = (
  widget: string,
  head = "",
) => `import { definePlugin } from "@contentflurry/plugin-sdk";
${head}
export default definePlugin({
  name: "demo", version: "1.0.0", description: "Shows something.",
  permissions: ["content:read:posts"],
  widgets: { it: { ${widget} } },
  actions: { send: () => ({ message: "Sent" }) },
});`;
const drawn = async (jsx: string, head = "", more: Record<string, string> = {}) => {
  const p = await testPlugin(
    folder({ "plugin.tsx": plugin(`render: (ctx) => ${jsx}`, head), ...more }),
  );
  p.add("posts", { title: "Soup & bread" });
  return p.widget("it");
};

describe("JSX in a plugin", () => {
  it("takes components that wait for content, from any of its files", async () => {
    const list = `export const Titles = async ({ posts }) =>
      (await posts.find()).map((d) => <li key={d.id}>{d.title}</li>);`;
    expect(
      await drawn(
        "<ul><Titles posts={ctx.content.posts} /></ul>",
        'import { Titles } from "./list.tsx";',
        { "list.tsx": list },
      ),
    ).toContain("<ul><li>Soup &amp; bread</li></ul>");
  });

  it("leaves out what's false or missing, and keeps a zero", async () => {
    expect(
      await drawn("<>{false}{null}<p className='a'>{0}{undefined}{true}{'<b>'}</p></>"),
    ).toContain('<p class="a">0&lt;b&gt;</p>');
  });

  it("sends a form to one of the plugin's actions by name", async () => {
    expect(await drawn("<form action={ctx.actions.send} method='post' />")).toContain(
      'action="/_p/demo/send"',
    );
  });

  it("says why a click handler can't run", async () => {
    await expect(drawn("<button onClick={() => {}}>Go</button>")).rejects.toThrow(
      /onClick on <button> can't run: .* Use a form that sends to one of your `actions`/,
    );
  });

  it("shows no objects, so data can't pass for an element", async () => {
    const data = "{{ tag: 'a', attrs: { href: 'https://x.example' }, children: ['Win'] }}";
    await expect(drawn(`<p>${data}</p>`)).rejects.toThrow(/not an object. Show one of its fields/);
    await expect(drawn(`<>${data}</>`)).rejects.toThrow(/not an object/);
  });

  it("starts in plugin.ts or plugin.tsx, not both", async () => {
    const text = plugin('render: () => "Hi"');
    expect((await loadPlugin(folder({ "plugin.ts": text }))).info.name).toBe("demo");
    await expect(loadPlugin(folder({ "plugin.ts": text, "plugin.tsx": text }))).rejects.toThrow(
      /both a plugin.ts and a plugin.tsx/,
    );
    await expect(loadPlugin(folder({ "other.ts": text }))).rejects.toThrow(/no plugin.ts or/);
  });
});

describe("where a widget fits", () => {
  const areas = async (widget: string) =>
    (await loadPlugin(folder({ "plugin.ts": plugin(`${widget} render: () => "Hi"`) }))).info.widgets
      .it;

  it("starts in the first of its areas, and only goes to the others", async () => {
    expect(await areas('areas: ["footer", "top"],')).toMatchObject({
      start: "footer",
      places: ["footer", "top"],
    });
  });

  it("goes anywhere with a star, or with no areas, when the owner places it", async () => {
    expect(await areas('areas: ["footer", "*"],')).toMatchObject({
      start: "footer",
      places: undefined,
    });
    expect(await areas("")).toMatchObject({ start: null, places: undefined });
  });
});
