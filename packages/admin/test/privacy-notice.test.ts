import { describe, expect, it } from "vitest";
import { privacyNotice } from "../src/privacy-notice.ts";

const site = {
  name: "Books",
  activityDays: 90,
  sessionDays: 30,
  plugins: [],
  members: false,
  comments: false,
  subscribers: false,
  votes: false,
  viewDays: null,
};

describe("the privacy notice", () => {
  it("says there are no cookies only when there are none", () => {
    expect(privacyNotice(site)).toContain("We don't set cookies for visitors.");
    const voting = privacyNotice({ ...site, votes: true });
    expect(voting).not.toContain("We don't set cookies");
    expect(voting).toContain("tells us it's the same browser, for a year");
    expect(voting).not.toContain("**Signing in:**");
  });

  it("names the cookies for signing in and commenting", () => {
    const text = privacyNotice({ ...site, comments: true });
    expect(text).toContain("**Signing in:** one cookie keeps you signed in for 30 days");
    expect(text).toContain("**Commenting:** one keeps what you wrote for 30 minutes");
    expect(text).toContain("**Your account and your comments:** you asked for them");
  });

  it("says why it may keep each thing", () => {
    expect(privacyNotice(site)).toContain("## Why we may keep it");
    expect(privacyNotice(site)).not.toContain("**Our emails:**");
    expect(privacyNotice({ ...site, subscribers: true })).toContain(
      "**Our emails:** you agreed to get them",
    );
  });
});
