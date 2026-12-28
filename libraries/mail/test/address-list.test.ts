import { describe, expect, it } from "vitest";
import { readAddresses } from "../src/index.ts";

describe("a list from another service", () => {
  it("is read from MailPoet's file, without who stopped on any list", () => {
    const file = [
      '\uFEFFEmail,"First name","List status","Global status",List',
      'Ann@Example.com,"Ann, ""A""",subscribed,subscribed,News',
      "ann@example.com,Ann,subscribed,subscribed,Extra",
      "bo@example.com,,subscribed,unsubscribed,News",
      "cy@example.com,,subscribed,subscribed,News",
      "cy@example.com,,unsubscribed,subscribed,Extra",
      "di@example.com,,subscribed,inactive,News",
      "ed@example.com,,unconfirmed,unconfirmed,News",
      ",,subscribed,subscribed,News",
      "",
    ].join("\r\n");
    expect(readAddresses(file)).toEqual({
      emails: ["ann@example.com"],
      leftOut: { unsubscribed: 2, inactive: 1, unconfirmed: 1 },
      stopped: ["bo@example.com", "cy@example.com"],
      unreadable: 1,
    });
  });

  it.each([
    ["a plain list", "a@example.com\nb@example.com\n"],
    ["semicolons", "Name;E-Mail;State\nA;a@example.com;Texas\nB;b@example.com;Ohio"],
    ["tabs", "Email address\tStatus\na@example.com\tActive\nb@example.com\t"],
    [
      "when they stopped",
      "Referred by,Email Address,UNSUB_TIME\nz@example.com,a@example.com,\n,b@example.com,\n,c@example.com,2024-01-02 10:00:00",
    ],
  ])("is read with %s", (_, file) => {
    expect(readAddresses(file).emails).toEqual(["a@example.com", "b@example.com"]);
  });
});
