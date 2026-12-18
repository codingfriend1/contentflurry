import { describe, expect, it } from "vitest";
import { videoEmbed, videoPlayer } from "../src/video.ts";

const id = "abcDEF-_123";
const player = `https://www.youtube-nocookie.com/embed/${id}`;

describe("a video's address", () => {
  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `http://youtube.com/watch?v=${id}&list=PL1&index=2`,
    `https://m.youtube.com/watch?app=desktop&v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=xyz`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/live/${id}?si=xyz`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `//www.youtube.com/embed/${id}`,
  ])("plays %s", (url) => {
    expect(videoPlayer(url)).toBe(player);
  });

  it.each([
    ["t=90", 90],
    ["t=1m30s", 90],
    ["start=90&x=1", 90],
    ["t=1h2m", 3720],
  ])("starts where it was shared at: %s", (at, start) => {
    expect(videoPlayer(`https://youtu.be/${id}?${at}`)).toBe(`${player}?start=${start}`);
  });

  it("plays Vimeo, also a video that isn't listed", () => {
    const at = "https://player.vimeo.com/video/12345678";
    expect(videoPlayer("https://vimeo.com/12345678")).toBe(`${at}?dnt=1`);
    expect(videoPlayer("https://vimeo.com/12345678/abcdef1234")).toBe(`${at}?h=abcdef1234&dnt=1`);
    expect(videoPlayer(`${at}?h=abcdef1234`)).toBe(`${at}?h=abcdef1234&dnt=1`);
    expect(videoPlayer("https://vimeo.com/12345678", { play: true })).toBe(
      `${at}?dnt=1&autoplay=1`,
    );
  });

  it("starts as it opens, for a player loaded once someone pressed play", () => {
    expect(videoPlayer(`https://youtu.be/${id}`, { play: true })).toBe(`${player}?autoplay=1`);
    expect(videoPlayer(`https://youtu.be/${id}?t=90`, { play: true })).toBe(
      `${player}?start=90&autoplay=1`,
    );
  });

  it.each([
    "",
    "youtube",
    "https://www.youtube.com/@someone",
    "https://www.youtube.com/playlist?list=PL123456789",
    "https://www.youtube.com/embed/videoseries?list=PL1",
    `https://evil.example/?https://youtu.be/${id}`,
    `https://youtu.be.evil.example/${id}`,
    `https://youtu.be/${id}" onload="x`,
    `javascript://youtu.be/${id}`,
  ])("isn't %s", (url) => {
    expect(videoEmbed(url)).toBeNull();
  });
});
