import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  Broker,
  keepDeliveryDays,
  openDatabase,
  type Principal,
  type WebhookEvent,
  webhookEvents,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    {
      can: ["see", "create", "write", "delete", "share"],
      tables: ["all"],
      fields: ["all", "published"],
      whose: "any",
      if: true,
    },
  ],
};
const cantSave = expect.objectContaining({ code: "CF-HOOK001" });
const everything = Object.keys(webhookEvents) as WebhookEvent[];

let broker: Broker;
let clock: Date;
let dir: string;
const open = () => {
  dir = mkdtempSync(join(tmpdir(), "cf-hooks-"));
  broker = new Broker({
    db: openDatabase(join(dir, "site.db")),
    clock: () => clock,
    mediaDir: join(dir, "media"),
    backupDir: join(dir, "backups"),
    types: {
      subscriber: { fields: { email: { kind: "text" } } } as never,
    },
    collectedTypes: ["subscriber"],
  });
  broker.principal(owner);
};
beforeEach(() => {
  clock = new Date("2026-01-01T00:00:00Z");
  open();
});

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const hook = (
  events: readonly string[] = everything,
  url = "https://tool.example/in",
  by = owner,
) => broker.webhooks.create(by, { name: "Chat", url, events: events as never }).id;
const sent = (id: string) => broker.webhooks.deliveries(owner, id).reverse();
const names = (id: string) => sent(id).map((d) => d.event);
const post = (p: Principal, slug: string) => broker.createDraft(p, "posts", { title: slug, slug });

describe("what a webhook is told", () => {
  it("hears about a post from draft to trash, by id, never what it says or who did it", () => {
    const id = hook();
    const doc = post(owner, "a-secret-title");
    broker.publish(owner, doc.id);
    const edit = (title: string) =>
      broker.updateDraft(
        owner,
        doc.id,
        { title },
        { baseVersionId: broker.get(owner, doc.id).versionId },
      );
    edit("More");
    broker.publish(owner, doc.id);
    broker.unpublish(owner, doc.id);
    broker.schedule.publishAt(owner, doc.id, new Date("2026-02-01T00:00:00Z"));
    broker.trash.put(owner, doc.id);
    expect(names(id)).toEqual([
      "content.published",
      "content.updated",
      "content.unpublished",
      "content.scheduled",
      "content.trashed",
    ]);
    const first = broker.webhooks.take(id);
    expect(first?.data).toEqual({
      id: doc.id,
      type: "posts",
      locale: "en",
      path: expect.stringContaining("a-secret-title"),
    });
    const all = JSON.stringify(Array.from({ length: 4 }, () => broker.webhooks.take(id)));
    expect(all).not.toContain("More");
    expect(all).not.toContain("user:owner");
  });

  it("only gets what it asked for", () => {
    const id = hook(["content.trashed"]);
    const doc = post(owner, "x");
    broker.publish(owner, doc.id);
    expect(names(id)).toEqual([]);
  });

  it("hears once that a draft is waiting, and again after someone published it", () => {
    const id = hook(["review.waiting"]);
    const agent = broker.principal(claude);
    const doc = post(agent, "x");
    const edit = (title: string) =>
      broker.updateDraft(
        agent,
        doc.id,
        { title },
        { baseVersionId: broker.get(owner, doc.id, { drafts: true }).versionId },
      );
    edit("one");
    edit("two");
    expect(names(id)).toHaveLength(1);
    broker.publish(owner, doc.id);
    edit("three");
    expect(names(id)).toHaveLength(2);
    post(owner, "mine");
    expect(names(id)).toHaveLength(2);
  });

  it("hears that a form came in, and nothing else about private types", () => {
    const id = hook();
    const plugin: Principal = {
      id: "plugin:newsletter",
      kind: "plugin",
      name: "newsletter",
      permissions: [
        {
          can: ["create", "write"],
          tables: ["subscriber"],
          fields: ["all"],
          whose: "any",
          if: true,
        },
        { can: ["see"], tables: ["subscriber"], fields: ["all"], whose: "any", if: true },
      ],
    };
    const doc = broker.createDraft(plugin, "subscriber", { email: "someone@example.com" });
    broker.updateDraft(plugin, doc.id, { email: "someone@example.org" }, { baseVersionId: "" });
    expect(names(id)).toEqual(["form.received"]);
    expect(JSON.stringify(broker.webhooks.take(id))).not.toContain("someone@");
  });

  it("says nothing about a change that wasn't saved", () => {
    const id = hook();
    const a = post(owner, "same");
    broker.publish(owner, a.id);
    expect(() => post(broker.principal(claude), "same")).toThrow();
    expect(names(id)).toEqual(["content.published"]);
  });

  it("hears once that backups fail", () => {
    const id = hook(["site.backup_failed"]);
    writeFileSync(join(dir, "backups"), "not a folder");
    expect(() => broker.backups.createDue()).toThrow();
    expect(() => broker.backups.createDue()).toThrow();
    expect(names(id)).toEqual(["site.backup_failed"]);
  });
});

describe("setting one up", () => {
  it("needs an address on the public internet, over https", () => {
    for (const url of [
      "nonsense",
      "http://tool.example/in",
      "https://user:pass@tool.example/",
      "https://localhost/in",
      "https://127.0.0.1/in",
      "https://2130706433/in",
      "https://[::1]/in",
      "https://[::ffff:169.254.169.254]/latest",
      "https://192.168.1.10/in",
    ])
      expect(() => hook(everything, url), url).toThrow(cantSave);
    expect(() => hook([])).toThrow(cantSave);
    expect(() => hook(["person.join"])).toThrow(cantSave);
    // A name that's too long is refused, not cut short.
    expect(() =>
      broker.webhooks.create(owner, {
        name: "x".repeat(61),
        url: "https://tool.example/in",
        events: ["media.added"],
      }),
    ).toThrow(cantSave);
  });

  it("is for people who manage the site, with their passkey, and never for Claude", () => {
    const editor = broker.invites.accept(
      broker.invites.create(owner, { name: "Ed", roles: ["editor"] }),
    ).principal;
    expect(() => hook(everything, undefined, editor)).toThrow();
    expect(() => broker.webhooks.find(editor)).toThrow();
    expect(() => hook(everything, undefined, { ...owner, confirmed: false })).toThrow(
      expect.objectContaining({ code: "CF-AUTH008" }),
    );
    const agent = broker.principal(claude);
    expect(() => hook(everything, undefined, agent)).toThrow();
    expect(() => broker.webhooks.find(agent)).toThrow();
  });

  it("keeps the address out of the activity log, except its site", () => {
    hook(everything, "https://hooks.example/T000/secret-token");
    const log = JSON.stringify(broker.activity.find(owner).entries);
    expect(log).toContain("hooks.example");
    expect(log).not.toContain("secret-token");
  });

  it("stops with whoever set it up, until someone who manages the site saves it", () => {
    const admin = broker.invites.accept(
      broker.invites.create(owner, { name: "Ada", roles: ["manager"] }),
    ).principal;
    const id = hook(everything, undefined, admin);
    broker.publish(owner, post(owner, "before").id);
    broker.staff.remove(owner, admin.id);
    expect(broker.webhooks.get(owner, id)?.stopped).toBe("maker");
    expect(broker.webhooks.take(id)).toBeNull();
    broker.publish(owner, post(owner, "after").id);
    expect(sent(id).map((d) => d.status)).toEqual(["failed"]);
    broker.webhooks.update(owner, id, { name: "Chat" });
    broker.publish(owner, post(owner, "again").id);
    expect(broker.webhooks.take(id)).toMatchObject({ event: "content.published" });
  });
});

describe("sending", () => {
  const published = () => {
    const id = hook(["content.published"]);
    broker.publish(owner, post(owner, "x").id);
    return id;
  };

  it("hands a message to one sender at a time, and again if that one stopped halfway", () => {
    const id = published();
    expect(broker.webhooks.due()).toEqual([id]);
    const first = broker.webhooks.take(id);
    expect(broker.webhooks.take(id)).toBeNull();
    later(121);
    expect(broker.webhooks.take(id)?.id).toBe(first?.id);
  });

  it("tries for about a day, then stops the webhook", () => {
    const id = published();
    const start = clock.getTime();
    for (let n = 1; n < 9; n++) {
      const m = broker.webhooks.take(id);
      expect(broker.webhooks.sent(m?.id as string, { status: 500 })).toEqual({
        status: "waiting",
        stopped: false,
      });
      clock = new Date(Date.parse(sent(id)[0]?.nextAt as string));
    }
    expect((clock.getTime() - start) / 3_600_000).toBeGreaterThan(23);
    const last = broker.webhooks.take(id);
    expect(broker.webhooks.sent(last?.id as string, { problem: "The connection failed" })).toEqual({
      status: "failed",
      stopped: true,
    });
    expect(broker.webhooks.get(owner, id)?.stopped).toBe("failing");
    broker.publish(owner, post(owner, "y").id);
    expect(sent(id)).toHaveLength(1);
    broker.webhooks.resume(owner, id);
    broker.webhooks.resend(owner, id, last?.id as string);
    expect(broker.webhooks.take(id)?.id).toBe(last?.id);
    expect(broker.webhooks.sent(last?.id as string, { status: 204 })?.status).toBe("sent");
  });

  it("waits as long as the tool asks, and stops at once when it says the address is gone", () => {
    const id = published();
    const m = broker.webhooks.take(id)?.id as string;
    broker.webhooks.sent(m, { status: 429, retryAfter: 3600 });
    expect(Date.parse(sent(id)[0]?.nextAt as string) - clock.getTime()).toBe(3_600_000);
    later(3600);
    broker.webhooks.take(id);
    expect(broker.webhooks.sent(m, { status: 410 })).toEqual({ status: "failed", stopped: true });
    expect(broker.webhooks.get(owner, id)?.stopped).toBe("gone");
  });

  it("tries a test once, and a failed test stops nothing", () => {
    const id = hook();
    broker.webhooks.test(owner, id);
    const m = broker.webhooks.take(id);
    expect(m?.event).toBe("webhook.test");
    expect(broker.webhooks.sent(m?.id as string, { status: 404 })).toEqual({
      status: "failed",
      stopped: false,
    });
  });

  it("drops what's waiting when it's paused, even a message on its way", () => {
    const id = published();
    const m = broker.webhooks.take(id)?.id as string;
    broker.webhooks.pause(owner, id);
    expect(broker.webhooks.sent(m, { status: 500 })?.status).toBe("failed");
    expect(broker.webhooks.due()).toEqual([]);
    expect(broker.webhooks.get(owner, id)?.stopped).toBe("paused");
  });

  it("forgets finished messages after a while", () => {
    const id = published();
    broker.webhooks.sent(broker.webhooks.take(id)?.id as string, { status: 200 });
    expect(broker.tidyQueues()).toBe(0);
    later((keepDeliveryDays + 1) * 86_400);
    expect(broker.tidyQueues()).toBe(1);
  });
});

it("a restore brings back no webhook that was removed, and sends nothing twice", async () => {
  const id = hook();
  broker.publish(owner, post(owner, "x").id);
  const backup = broker.backups.create(owner);
  broker.webhooks.remove(owner, id);
  await broker.backups.restore(owner, backup.name);
  expect(broker.webhooks.find(owner)).toEqual([]);
  expect(broker.webhooks.due()).toEqual([]);
});

it("lets someone who may only see the settings look at a webhook, and change nothing about it", () => {
  const looker: Principal = {
    id: "user:looker",
    kind: "user",
    name: "Looker",
    permissions: [{ can: ["see"], tables: ["settings"], fields: ["all"], whose: "any", if: true }],
  };
  const hooks = broker.webhooks;
  const { id } = hooks.create(owner, {
    name: "Chat",
    url: "https://example.com/hook",
    events: ["content.published"],
  });
  hooks.test(owner, id);
  const message = hooks.deliveries(looker, id)[0]?.id ?? "";
  expect(hooks.get(looker, id)?.name).toBe("Chat");
  for (const change of [
    () => hooks.pause(looker, id),
    () => hooks.resume(looker, id),
    () => hooks.test(looker, id),
    () => hooks.resend(looker, id, message),
    () => hooks.remove(looker, id),
  ])
    expect(change).toThrow(expect.objectContaining({ code: "CF-AUTH001" }));
  expect(hooks.get(owner, id)?.stopped).toBeNull();
  expect(hooks.deliveries(owner, id)).toHaveLength(1);
});
