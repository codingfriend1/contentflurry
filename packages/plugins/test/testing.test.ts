import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlugin, testPlugin } from "../src/index.ts";

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugin-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const plugin = (form: string, more = "", head = "") => `${head}
import { definePlugin, el, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",${more}
  types: { probe_note: type.collection({ fields: { text: f.text() } }) },
  fragments: { footer: "form" },
  routes: { send: "send" },
  handlers: {
    form: (input: any, ctx: any) => {
      ${form}
    },
    send: (input: any, ctx: any) => {
      ctx.create("probe_note", { text: input.form.text });
      ctx.emailOwner("New note", input.form.text);
      return { message: ctx.now };
    },
  },
});
`;

describe("testPlugin", () => {
  it("runs a plugin on a site in memory, with what it stores and sends", async () => {
    const site = await testPlugin(
      folder({
        "plugin.ts": plugin(
          'return el("p", null, input.path, ...ctx.query("post").map((d) => String(d.data.title)));',
          '\n  permissions: ["content:read:post", "email:send"],',
        ),
      }),
      { now: "2030-01-02T03:04:05.000Z" },
    );
    site.add("post", { title: "First <post>" });
    expect(await site.slot("footer", "/about")).toContain("/aboutFirst &lt;post&gt;");
    expect(await site.post("send", { text: "Hi" })).toEqual({
      message: "2030-01-02T03:04:05.000Z",
    });
    expect(site.stored("probe_note")).toEqual([{ text: "Hi" }]);
    expect(site.emails()).toEqual([{ subject: "New note", text: "Hi" }]);
    await expect(site.post("sned")).rejects.toThrow('no route called "sned". It has: send.');
    await expect(site.slot("header")).rejects.toThrow("It has: footer.");
  });

  it("keeps running a plugin that keeps failing, and says where it fails", async () => {
    const site = await testPlugin(folder({ "plugin.ts": plugin("return nope.x;") }));
    for (let i = 0; i < 5; i++)
      await expect(site.slot("footer")).rejects.toThrow(
        "'nope' is not defined (plugin.ts, line 12: return nope.x;)",
      );
  });
});

describe("errors for the plugin's author", () => {
  it.each([
    ["a typing mistake", plugin('return el("p", null, "x";'), /\(plugin\.ts, line 12: return el/],
    [
      "a crash while loading",
      plugin("return 1;", "", "const z = (undefined as any).q;"),
      /line 1: /,
    ],
    ["no default export", "export const a = 1;", /export default definePlugin/],
    [
      "a wrong name to import",
      plugin("return qq();", "", 'import { qq } from "@contentflurry/plugin-sdk";'),
      /has nothing called "qq"/,
    ],
    [
      "a missing handler",
      plugin("return 1;").replace('"form" }', '"frm" }'),
      /Its handlers are "form", "send"/,
    ],
    [
      "a misspelled permission",
      plugin("return 1;", '\n permissions: ["content:raed:post"],'),
      /Use one like/,
    ],
  ])("explains %s", async (_, source, message) => {
    await expect(loadPlugin(folder({ "plugin.ts": source }))).rejects.toThrow(message);
  });

  it("points into the right file, and names a missing permission", async () => {
    const lib = await testPlugin(
      folder({
        "plugin.ts": plugin("return x();", "", 'import { x } from "./lib.ts";'),
        "lib.ts": 'export const x = (): string => {\n\n  throw new Error("boom");\n};',
      }),
    );
    await expect(lib.slot("footer")).rejects.toThrow(
      'boom (lib.ts, line 3: throw new Error("boom");)',
    );
    const query = await testPlugin(folder({ "plugin.ts": plugin('return ctx.query("post");') }));
    await expect(query.slot("footer")).rejects.toThrow(
      /needs "content:read:post" in its permissions/,
    );
  });
});

describe("settings", () => {
  const withSettings = (settings: string) =>
    folder({
      "plugin.ts": `
import { definePlugin, setting } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "probe",
  version: "1.0.0",
  description: "For tests.",
  settings: { ${settings} },
  handlers: { read: (_, ctx) => ctx.settings },
});
`,
    });
  const all = `
    title: setting.text({ label: "Title", default: "Hi", maxLength: 5, required: true }),
    many: setting.number({ label: "How many", default: 3, min: 1, max: 9 }),
    on: setting.boolean({ label: "On", default: true }),
    side: setting.choice({ label: "Side", choices: { left: "Left", right: "Right" }, default: "left" }),
    days: setting.choices({ label: "Days", choices: { mon: "Monday", tue: "Tuesday" } }),`;

  it("reach handlers as the owner's choices over the defaults", async () => {
    const dir = withSettings(all);
    expect(await (await testPlugin(dir)).call("read")).toEqual({
      title: "Hi",
      many: 3,
      on: true,
      side: "left",
      days: [],
    });
    const chosen = { title: "Yo", many: 9, on: false, side: "right", days: ["tue"] };
    expect(await (await testPlugin(dir, { settings: chosen })).call("read")).toEqual(chosen);
    await expect(testPlugin(dir, { settings: { title: "Too long", many: 12 } })).rejects.toThrow(
      "“Title” can have up to 5 characters. It has 8. “How many” has to be between 1 and 9.",
    );
    await expect(testPlugin(dir, { settings: { titel: "x" } })).rejects.toThrow(
      'no setting called "titel"',
    );
  });

  it.each([
    ['a: setting.text({ label: "" })', /settings\.a\.label/],
    [
      'a: setting.number({ label: "A", default: 5, max: 3 })',
      /settings\.a\.default: must be 3 or less/,
    ],
    [
      'a: setting.choice({ label: "A", choices: { x: "X", y: "Y" }, default: "z" as any })',
      /must be one of its choices: x, y/,
    ],
    ['"a-b": setting.boolean({ label: "A", default: true })', /settings\.a-b/],
  ])("are refused when they can't work: %s", async (settings, message) => {
    await expect(loadPlugin(withSettings(settings))).rejects.toThrow(message);
  });
});
