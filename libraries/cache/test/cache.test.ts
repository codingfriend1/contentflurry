import { expect, it } from "vitest";
import { anything, cache } from "../src/index.ts";

const counting = (options = {}) => {
  const made: string[] = [];
  const pages = cache<string>(options);
  const ask = (name: string, uses: string, how = {}) =>
    pages.get(
      name,
      (use) => {
        use(uses);
        made.push(name);
        return name;
      },
      how,
    );
  return { made, pages, ask };
};
it("makes again only what used what changed", async () => {
  const { made, pages, ask } = counting();
  const visit = async () => {
    await ask("/blog", "posts");
    await ask("/about", "pages/about");
    await ask("clock", anything);
  };
  await visit();
  await visit();
  expect(made).toEqual(["/blog", "/about", "clock"]);
  made.length = 0;
  pages.changed("posts");
  await visit();
  expect(made).toEqual(["/blog", "clock"]);
  made.length = 0;
  pages.clear();
  await visit();
  expect(made).toHaveLength(3);
});
it("makes one for everyone who asks at the same moment", async () => {
  const { made, ask } = counting();
  await Promise.all([ask("/", "site"), ask("/", "site")]);
  expect(made).toEqual(["/"]);
});
it("doesn't keep one that was being made while something changed", async () => {
  const pages = cache<string>();
  let title = "Old";
  const draw = () =>
    pages.made("/", async (uses) => {
      uses("site");
      const t = title;
      await new Promise((r) => setTimeout(r, 5));
      return t;
    });
  const first = draw();
  title = "New";
  pages.changed("site");
  expect((await first).current()).toBe(false);
  const next = await draw();
  expect([next.value, next.current()]).toEqual(["New", true]);
});
it("lets one go after its time, and after a change outside", async () => {
  let now = 0,
    version = 1;
  const { made, ask } = counting({ clock: () => now, outside: () => version });
  await ask("open", "hours", { seconds: 60 });
  now = 59_000;
  await ask("open", "hours", { seconds: 60 });
  expect(made).toHaveLength(1);
  now = 60_000;
  await ask("open", "hours", { seconds: 60 });
  expect(made).toHaveLength(2);
  version = 2;
  await ask("open", "hours", { seconds: 60 });
  expect(made).toHaveLength(3);
});
it("holds a few of the names anyone can make up, and stays under its memory", async () => {
  const some = counting({ limit: { most: 2, when: (name: string) => name.includes("?") } });
  for (const n of ["/", "/?1", "/?2", "/?3", "/", "/?1", "/?3"]) await some.ask(n, "site");
  expect(some.made).toEqual(["/", "/?1", "/?2", "/?3", "/?1"]);
  const small = counting({ size: () => 10, maxMemory: 20 });
  for (const n of ["a", "b", "a", "c", "a", "b"]) await small.ask(n, "site");
  expect(small.made).toEqual(["a", "b", "c", "b"]);
});
