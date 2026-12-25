import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const day = 86_400_000;
const stopped = expect.objectContaining({ code: "CF-AUTH012" });
const refused = expect.objectContaining({ code: "CF-AUTH001" });

let broker: Broker;
let time: number;
let file: string;
beforeEach(() => {
  time = Date.parse("2026-03-01T12:00:00Z");
  file = join(mkdtempSync(join(tmpdir(), "cf-ends-")), "site.db");
  broker = new Broker({ db: openDatabase(file), clock: () => new Date(time) });
  broker.principal(owner);
});

const inDays = (n: number) => new Date(time + n * day);
const join_ = (name: string, roles: string[], endsAt: Date | null = null) =>
  broker.invites.accept(broker.invites.create(owner, { name, roles, endsAt }));
const now = (p: Principal) => broker.principal(p);
const passkey = (p: Principal) =>
  broker.passkeys.create(p, { id: `k-${p.id}`, publicKey: "k", counter: 0, name: "Key" });
const post = (p: Principal, slug: string) => broker.createDraft(p, "posts", { title: slug, slug });

describe("access that ends", () => {
  it("stops at once on its date, in every way in, and can be extended", () => {
    const { principal: sam, session } = join_("Sam", ["editor"], inDays(10));
    passkey(sam);
    const item = post(owner, "a");
    const link = broker.previews.maker(sam);
    time += 9 * day;
    expect(broker.sessions.who(session)?.id).toBe(sam.id);
    expect(broker.previews.works(link, item.id)).toBe(true);
    time += day;
    expect(broker.sessions.who(session)).toBeNull();
    expect(() => broker.publish(now(sam), item.id)).toThrow(refused);
    expect(broker.previews.works(link, item.id)).toBe(false);
    expect(() => broker.passkeys.signIn(`k-${sam.id}`, 1)).toThrow(stopped);
    const again = broker.invites.create(owner, { name: "Sam", principalId: sam.id });
    expect(() => broker.invites.accept(again)).toThrow(stopped);

    broker.staff.update(owner, sam.id, { roles: ["editor"], endsAt: inDays(5) });
    expect(broker.sessions.who(session)?.id).toBe(sam.id);
    // The refused link wasn't used up.
    expect(broker.invites.accept(again).principal.id).toBe(sam.id);
    broker.staff.update(owner, sam.id, { roles: ["editor"], endsAt: null });
    expect(broker.staff.find(owner).find((p) => p.id === sam.id)?.endsAt).toBeNull();
  });

  it("ends what Claude can do for them too", () => {
    const { principal: sam } = join_("Sam", ["editor"], inDays(1));
    const item = post(owner, "a");
    const claude = () =>
      broker.principal({ id: "agent:claude", kind: "agent", name: "Claude", for: { id: sam.id } });
    expect(broker.get(claude(), item.id, { drafts: true }).id).toBe(item.id);
    time += day;
    expect(() => broker.get(claude(), item.id, { drafts: true })).toThrow();
  });

  it("needs a date that isn't past, unless it's left as it was", () => {
    expect(() => join_("Sam", ["editor"], inDays(-1))).toThrow(/today or later/);
    const { principal: sam } = join_("Sam", ["editor"], inDays(1));
    const ends = inDays(1);
    time += 2 * day;
    broker.staff.update(owner, sam.id, { roles: ["writer"], endsAt: ends });
    broker.staff.update(owner, sam.id, { roles: ["reviewer"] });
    expect(broker.staff.find(owner).find((p) => p.id === sam.id)).toMatchObject({
      stopped: "ended",
      endsAt: ends.toISOString(),
      roles: ["reviewer"],
    });
    expect(() =>
      broker.staff.update(owner, sam.id, { roles: ["reviewer"], endsAt: inDays(-0.5) }),
    ).toThrow(/today or later/);
  });

  it("can't outlive an invite that waited past the end date", () => {
    const token = broker.invites.create(owner, {
      name: "Sam",
      roles: ["editor"],
      endsAt: inDays(1),
    });
    time += 2 * day;
    expect(() => broker.invites.accept(token)).toThrow(stopped);
    expect(broker.staff.find(owner)).toHaveLength(1);
  });
});

describe("pausing someone", () => {
  it("signs them out, and lets them back in with the same roles", () => {
    const { principal: sam, session } = join_("Sam", ["editor"]);
    const item = post(owner, "a");
    // Stopping someone never waits for a passkey, but letting them back in does.
    broker.staff.pause({ ...now(owner), confirmed: false }, sam.id);
    expect(broker.sessions.who(session)).toBeNull();
    expect(() => broker.get(now(sam), item.id, { drafts: true })).toThrow(refused);
    expect(broker.access.check(owner, { id: sam.id }, item.id).who.stopped).toBe("paused");
    expect(() => broker.staff.resume({ ...now(owner), confirmed: false }, sam.id)).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    broker.staff.resume(owner, sam.id);
    expect(now(sam).roles).toEqual(["editor"]);
    // A sign-in from before doesn't come back with them.
    expect(broker.sessions.who(session)).toBeNull();
  });

  it("ends the invites they made", () => {
    const { principal: alex } = join_("Alex", ["manager"]);
    const token = broker.invites.create(alex, { name: "Backdoor", roles: ["editor"] });
    expect(broker.invites.get(token)?.name).toBe("Backdoor");
    broker.staff.pause(owner, alex.id);
    expect(broker.invites.get(token)).toBeNull();
    expect(() => broker.invites.accept(token)).toThrow(/expired/);
    broker.staff.resume(owner, alex.id);
    broker.staff.update(owner, alex.id, { roles: ["editor"] });
    expect(broker.invites.get(token)).toBeNull();
  });

  it("holds back what they scheduled, and keeps their drafts waiting for a look", () => {
    const { principal: ed } = join_("Ed", ["editor"]);
    const { principal: sam } = join_("Sam", ["writer"]);
    const item = post(ed, "a");
    const draft = post(sam, "b");
    broker.schedule.publishAt(ed, item.id, inDays(1));
    broker.staff.pause(owner, ed.id);
    broker.staff.pause(owner, sam.id);
    time += 2 * day;
    expect(broker.schedule.publishDue()).toMatchObject([{ id: item.id, published: false }]);
    expect(broker.review.find(owner).docs.map((d) => d.doc.id)).toContain(draft.id);
  });

  it("can't stop the owner, yourself, or a manager unless you're the owner", () => {
    const { principal: alex } = join_("Alex", ["manager"]);
    const { principal: kim } = join_("Kim", ["manager"]);
    expect(() => broker.staff.pause(owner, owner.id)).toThrow(/yourself/);
    expect(() => broker.staff.pause(alex, owner.id)).toThrow(/only the owner/);
    expect(() => broker.staff.pause(alex, kim.id)).toThrow(/only the owner/);
    const { principal: ed } = join_("Ed", ["editor"]);
    expect(() => broker.staff.pause(ed, alex.id)).toThrow(refused);
  });
});

describe("a sign-in link that works once", () => {
  it("stays used after a restart, until it runs out", () => {
    const ends = time + 10 * 60_000;
    expect(broker.sessions.useLink("n1", ends)).toBe(true);
    expect(broker.sessions.useLink("n1", ends)).toBe(false);
    expect(broker.sessions.useLink("n2", ends)).toBe(true);
    const restarted = new Broker({ db: openDatabase(file), clock: () => new Date(time) });
    expect(restarted.sessions.useLink("n1", ends)).toBe(false);
    // Once it has run out, the link itself is refused, so it isn't kept.
    time = ends;
    expect(restarted.pruneSignIns()).toBeGreaterThanOrEqual(2);
    expect(restarted.sessions.useLink("n1", ends + 60_000)).toBe(true);
  });
});

describe("the access review", () => {
  it("points out people the site hasn't seen for a while, from what it keeps anyway", () => {
    const { principal: sam } = join_("Sam", ["editor"]);
    const { principal: kit } = join_("Kit", ["writer"]);
    time += 91 * day;
    broker.activity.prune();
    broker.pruneSignIns();
    post(kit, "a");
    const { principal: lee } = join_("Lee", ["reviewer"]);
    const review = broker.staff.review(owner);
    const by = (id: string) => review.people.find((p) => p.id === id);
    expect(by(sam.id)).toMatchObject({ quiet: true, lastActiveAt: null });
    expect(by(kit.id)).toMatchObject({ quiet: false });
    expect(by(lee.id)).toMatchObject({ quiet: false });
  });

  it("remembers when it was last done, and is only for people who manage access", () => {
    expect(broker.staff.review(owner).last).toBeNull();
    broker.staff.reviewed(owner);
    expect(broker.staff.review(owner).last).toEqual({
      at: new Date(time).toISOString(),
      by: owner.id,
    });
    const { principal: ed } = join_("Ed", ["editor"]);
    expect(() => broker.staff.review(ed)).toThrow(refused);
    expect(() => broker.staff.reviewed(ed)).toThrow(refused);
  });
});
