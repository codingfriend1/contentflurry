import { describe, expect, it } from "vitest";
import { isRobot, visitDevice, visitFrom } from "../src/index.ts";

describe("where a visit came from", () => {
  const from = (referrer: string, search = "") => visitFrom(referrer, search, "blog.example");
  it("becomes a word or two", () => {
    for (const [referrer, source, site] of [
      ["", "direct", ""],
      ["nonsense", "direct", ""],
      ["https://www.google.co.uk/", "search", "Google"],
      ["https://www.google.com/", "search", "Google"],
      ["https://gemini.google.com/app", "ai", "Gemini"],
      ["https://mail.google.com/mail/u/0", "email", "Gmail"],
      ["android-app://com.google.android.gm/", "email", "Gmail"],
      ["https://l.facebook.com/l.php?u=secret", "social", "Facebook"],
      ["https://t.co/abc", "social", "X"],
      ["https://netflix.com/", "referral", "netflix.com"],
      ["https://www.friend.example/post?me=1", "referral", "friend.example"],
      ["https://notgoogle.com.evil.example/", "referral", "notgoogle.com.evil.example"],
    ] as const)
      expect(from(referrer), referrer).toMatchObject({ source, site, cameFrom: "" });
    expect(from("https://blog.example/a?q=me#x")).toEqual({
      source: "internal",
      site: "",
      campaign: "",
      cameFrom: "/a",
    });
  });

  it("believes the link first, and keeps nothing that could stand for a person", () => {
    expect(from("", "?utm_source=Facebook&utm_campaign=Spring sale")).toMatchObject({
      source: "social",
      site: "Facebook",
      campaign: "Spring sale",
    });
    expect(from("", "?utm_source=weekly&utm_medium=email")).toMatchObject({
      source: "email",
      site: "weekly",
    });
    expect(from("https://t.co/x", "?utm_source=partner")).toMatchObject({
      source: "referral",
      site: "partner",
    });
    for (const mark of ["sam@example.com", "user-1234567", "0123456789abcdef", "a".repeat(61)])
      expect(from("", `?utm_campaign=${mark}&utm_source=${mark}`)).toMatchObject({
        source: "direct",
        site: "",
        campaign: "",
      });
  });
});

it("tells a phone, a tablet and a computer apart, and a robot from a browser", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/18 Safari/605";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604";
  expect(visitDevice(mac, false)).toBe("computer");
  expect(visitDevice(mac, true)).toBe("tablet");
  expect(visitDevice(iphone, true)).toBe("phone");
  expect(visitDevice("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari", true)).toBe("phone");
  expect(visitDevice("Mozilla/5.0 (Linux; Android 15; SM-X910) Safari", true)).toBe("tablet");
  expect(visitDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140", true)).toBe(
    "computer",
  );
  expect([mac, iphone].some(isRobot)).toBe(false);
  for (const robot of ["", "curl/8", "Mozilla/5.0 (compatible; Googlebot/2.1)", "HeadlessChrome/1"])
    expect(isRobot(robot), robot).toBe(true);
});
