import { readdirSync, readFileSync } from "node:fs";
import { videoPlayers } from "@contentflurry/schema/video";
import { describe, expect, it } from "vitest";
import { viewAfterSeconds } from "../src/data/views.ts";
import {
  answerScript,
  countScript,
  moreScript,
  pageScript,
  playScript,
} from "../src/net/page-policy.ts";

describe("the scripts a public page can run", () => {
  it("are whole scripts a browser can run", () => {
    for (const script of [pageScript, answerScript, moreScript, playScript, countScript])
      expect(() => new Function(script)).not.toThrow();
  });

  it("know the same video players and reading time as the site", () => {
    expect(playScript).toContain(
      `const players = ${JSON.stringify(videoPlayers.split(" "))}`.replaceAll(",", ", "),
    );
    expect(countScript).toContain(`const after = ${viewAfterSeconds};`);
  });

  it("leave their comments and indents in the files, not in every page", () => {
    for (const script of [pageScript, answerScript, moreScript, playScript, countScript]) {
      expect(script).not.toMatch(/^\s|^\/\/|\n\s|\n\/\//);
      expect(script).not.toContain("\n\n");
    }
  });

  it("keep to what lets whole lines be taken away", () => {
    // A comment after code, or text over several lines, would be broken by taking lines away.
    const folder = new URL("../assets/page/", import.meta.url);
    for (const name of readdirSync(folder)) {
      for (const line of readFileSync(new URL(name, folder), "utf8").split("\n")) {
        expect(line, name).not.toMatch(/\S.*\s\/\/\s|\/\*/);
        expect((line.match(/`/g) ?? []).length % 2, `${name}: ${line}`).toBe(0);
      }
    }
  });
});
