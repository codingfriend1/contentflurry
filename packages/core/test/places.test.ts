import { describe, expect, it } from "vitest";
import { placeLabel, themePlaces } from "../src/index.ts";

describe("a theme's places", () => {
  it("are the ones its files have, in the order a visitor meets them", () => {
    const places = themePlaces({
      "Shell.tsx": `<Slot name="footer" /> <Slot name="top"/> {/* <Slot name="old" /> */} <SlotMachine name="no" />`,
      "layouts/Article.tsx": `<Slot\n  name={"article.end"}>own</Slot><Slot name='sidebar' /><Slot name="Bad Name" />`,
      "data.ts": `const a = '<Slot name="nope" />';`,
      "theme.json": `{ "places": { "sidebar": "Beside every article", "ghost": "Not there" } }`,
    });
    expect(places).toEqual([
      { id: "top", label: "Top of every page" },
      { id: "article.end", label: "End of every article" },
      { id: "footer", label: "Bottom of every page" },
      { id: "sidebar", label: "Beside every article" },
    ]);
    expect(themePlaces({ "a.tsx": "", "theme.json": "nonsense" })).toEqual([]);
    expect(placeLabel("home.hero")).toBe("Home hero");
  });
});
