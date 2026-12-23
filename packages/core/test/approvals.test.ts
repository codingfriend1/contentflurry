import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { Broker, openDatabase, type Permission, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const site = { secret: "site-secret", host: "example.com" };
const asks: Permission = {
  can: ["write"],
  tables: ["settings"],
  fields: ["all"],
  whose: "any",
  if: true,
  needsApproval: true,
};
const hook = {
  name: "Chat",
  url: "https://chat.example/in",
  events: ["content.published" as const],
};
const storage = {
  endpoint: "https://s3.eu-west-1.example.com",
  bucket: "copies",
  accessKey: "KEYID",
};

let broker: Broker;
let clock: Date;
const claudeFor = (who: { id: string }) =>
  broker.principal({ id: "agent:claude", kind: "agent", name: "Claude", for: { id: who.id } });
const claude = () => claudeFor(owner);

beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  const dir = mkdtempSync(join(tmpdir(), "cf-approvals-"));
  broker = new Broker({ db: openDatabase(join(dir, "site.db")), clock: () => clock });
  broker.principal(owner);
  claude();
  const role = broker.roles.create(owner, { name: "Asks for settings", permissions: [asks] }).id;
  broker.agents.update(owner, "agent:claude", { roles: ["claude", role] });
});

it("makes the one approved change once, as the helper, with the person's approval logged", () => {
  expect(() => broker.webhooks.create(claude(), hook)).toThrow();
  const asked = broker.approvals.ask(claude(), "webhooks.create", hook);
  expect(asked.says).toEqual([
    "Add a webhook called “Chat”.",
    "It sends a message to https://chat.example/in when something goes live.",
  ]);
  expect(broker.webhooks.find(owner)).toEqual([]);
  broker.approvals.approve(owner, asked.fingerprint, {}, site);
  expect(broker.webhooks.find(owner).map((w) => w.url)).toEqual([hook.url]);
  const log = broker.activity.find(owner).entries;
  expect(log.find((e) => e.action === "approval.approved")).toMatchObject({
    principalId: owner.id,
  });
  // Used up, and nothing else opened after it.
  expect(() => broker.approvals.approve(owner, asked.fingerprint, {}, site)).toThrow(
    /isn't waiting/,
  );
  expect(() => broker.webhooks.create(claude(), { ...hook, name: "Again" })).toThrow();
});

it("takes the secret only from the person, never from the helper", () => {
  expect(() =>
    broker.approvals.ask(claude(), "offsite.save", { ...storage, secretKey: "x" }),
  ).toThrow(/leave out secretKey/);
  const asked = broker.approvals.ask(claude(), "offsite.save", storage);
  expect(asked.secrets).toEqual(["secretKey"]);
  broker.approvals.approve(owner, asked.fingerprint, { secretKey: "typed-by-owner" }, site);
  expect(broker.offsite.get(owner)).toMatchObject(storage);
});

it("a fingerprint approves only its own change, within the hour", () => {
  const one = broker.approvals.ask(claude(), "webhooks.create", hook);
  const two = broker.approvals.ask(claude(), "webhooks.create", {
    ...hook,
    url: "https://b.example/in",
  });
  expect(one.fingerprint).not.toBe(two.fingerprint);
  broker.approvals.approve(owner, one.fingerprint, {}, site);
  expect(broker.webhooks.find(owner).map((w) => w.url)).toEqual([hook.url]);
  clock = new Date(clock.getTime() + 61 * 60_000);
  expect(broker.approvals.find(owner)).toEqual([]);
  expect(() => broker.approvals.approve(owner, two.fingerprint, {}, site)).toThrow(/isn't waiting/);
});

it("is only for what's listed, what its role names, and what its person can do", () => {
  expect(() => broker.approvals.ask(claude(), "staff.invite", {})).toThrow(/can't be asked for/);
  expect(() =>
    broker.approvals.ask(claude(), "webhooks.create", { ...hook, url: "http://x" }),
  ).toThrow(/https/);
  for (let i = 0; i < 3; i++) broker.approvals.ask(claude(), "webhooks.create", hook);
  expect(() => broker.approvals.ask(claude(), "webhooks.create", hook)).toThrow(/3 changes/);
  // Only the person it works for can approve.
  const writer = broker.invites.accept(
    broker.invites.create(owner, { name: "Sam", roles: ["writer"] }),
  );
  const sam = broker.principal(writer.principal);
  const waiting = broker.approvals.find(owner)[0]?.fingerprint ?? "";
  expect(() => broker.approvals.approve(sam, waiting, {}, site)).toThrow(/isn't waiting/);
  // Working for someone who can't change settings, it can't ask.
  expect(() => broker.approvals.ask(claudeFor(sam), "webhooks.create", hook)).toThrow(
    /role doesn't/,
  );
  // Taking it out of the role ends what waits.
  broker.agents.update(owner, "agent:claude", { roles: ["claude"] });
  expect(() => broker.approvals.approve(owner, waiting, {}, site)).toThrow(/role doesn't/);
});

it("asking is about settings only, as one whole change, and opens nothing by itself", () => {
  const save = (p: Permission) => () => broker.roles.create(owner, { name: "x", permissions: [p] });
  expect(save({ ...asks, tables: ["people"] })).toThrow(/only for settings/);
  expect(save({ ...asks, can: ["see"] } as Permission)).toThrow(/writing all its fields/);
  expect(save({ ...asks, if: { published: true } })).toThrow(/whose any and if true/);
  const { needsApproval: _, ...plain } = asks;
  expect(save(plain)).toThrow(/only the Owner and Manager/);
  expect(() => broker.offsite.remove(claude())).toThrow();
});
