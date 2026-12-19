import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { loadPluginFiles } from "../src/index.ts";

/** Every whole plugin the guides show, so what people copy from them works. */
const examples = ["guides/12-build-a-plugin.md", "pages/developers.md"]
  .map((file) => readFileSync(new URL(`../../../website/content/${file}`, import.meta.url), "utf8"))
  .flatMap((text) => [...text.matchAll(/```tsx?\n([\s\S]*?)```/g)].map((m) => m[1] ?? ""))
  .filter((code) => code.includes("export default definePlugin") && !/^ *\/\/ …$/m.test(code));

it.each(examples.map((code) => [/name: "(.*)"/.exec(code)?.[1], code]))(
  "the %s plugin in the guides loads",
  async (name, code) => {
    const part = /part="(\w+)"/.exec(code)?.[1];
    const { info } = await loadPluginFiles(
      {
        "plugin.tsx": code,
        ...(part && { [`interactive/${part}.tsx`]: "export default () => <p>Hi</p>;" }),
      },
      "the guide",
    );
    expect(info.name).toBe(name);
  },
);
