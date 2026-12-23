import type { Broker } from "@contentflurry/core";
import { createLogger } from "@contentflurry/core";
import { expect, it } from "vitest";
import { startMail } from "../src/background/mail.ts";
import { startTimers } from "../src/background/timers.ts";

it("records an email that was going out when the site stopped, and leaves the rest for later", async () => {
  const log = createLogger({ sink: () => {} });
  const timers = startTimers(log);
  const waiting = [{ id: "one" }, { id: "two" }];
  const recorded: string[] = [];
  let accept = () => {};
  const mailer = startMail({
    broker: {
      mail: { account: () => ({ password: "x", notifyTo: "" }), sent: () => {} },
      members: {
        takeMail: () => waiting.shift() ?? null,
        recordMail: (id: string) => void recorded.push(id),
      },
      subscribers: { isOn: () => false },
      ownerMail: { take: () => [] },
      pluginMail: { take: () => null },
    } as unknown as Broker,
    secret: "s",
    siteUrl: () => "https://example.com",
    siteName: () => "Site",
    log,
    timers,
    sender: () =>
      new Promise((done) => {
        accept = () => done(null);
      }),
    memberLetter: () => ({ to: "a@b.example", subject: "Hello", paragraphs: [] }),
    subscriberLetter: async () => null,
  });
  void mailer.flush();
  await new Promise((r) => setTimeout(r, 0));
  const finished = timers.finish(5000);
  accept();
  await finished;
  timers.stop();
  expect(recorded).toEqual(["one"]);
  expect(waiting).toEqual([{ id: "two" }]);
});
