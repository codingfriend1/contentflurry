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
});
