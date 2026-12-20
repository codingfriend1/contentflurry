import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Broker, maxPluginCalls, openDatabase, type Principal } from "@contentflurry/core";
import { definePlugin } from "@contentflurry/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
  describePermission,
  loadPlugin,
  type OutsideRequest,
  PluginHost,
  pluginTypes,
  testPlugin,
} from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    { can: ["create", "write"], tables: ["all"], fields: ["all"], whose: "any", if: true },
  ],
};

function folder(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "cf-plugin-"));
  writeFileSync(
    join(dir, "plugin.ts"),
    `import { definePlugin, f, type } from "@contentflurry/plugin-sdk";
export default definePlugin({ name: "mail", version: "1.0.0", description: "Tests services.", ${body} });`,
  );
  return dir;
}
const services = (host = `host: "api.mailer.com", `) =>
  `services: { mailer: { ${host}why: "add people to your list", key: {} } },`;
const ask = `actions: {
  ask: async ({ req, services }) => {
    const { path = "/v1", options } = req.json() ?? {};
    const r = await services.mailer[options?.method?.toLowerCase() ?? "get"](path, options);
    return [r.status, r.ok, r.text(), r.headers];
  },
  caught: async ({ services }) => { try { await services.mailer.get("/"); return "ok"; } catch (e) { return e.message; } },
}`;
/** What `ask` is to send. */
const asking = (what: { path?: unknown; options?: unknown }) => ({
  req: { body: JSON.stringify(what) },
});

async function site(
  body: string,
  request: OutsideRequest = async () => ({ status: 200, headers: {}, body: "{}" }),
) {
  let time = Date.parse("2026-12-15T12:00:00Z");
  const clock = () => new Date(time);
  const plugin = await loadPlugin(folder(body));
  const broker = new Broker({
    db: openDatabase(":memory:"),
    clock,
    mediaDir: mkdtempSync(join(tmpdir(), "cf-media-")),
  });
  broker.pluginKinds.set(pluginTypes([plugin]));
  broker.principal(owner);
  const sent: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string | undefined;
  }[] = [];
  const host = new PluginHost({
    broker,
    plugins: [plugin],
    clock,
    outside: {
      secret: "site-secret",
      request: (url, message, options) => {
        sent.push({ url, ...message });
        return request(url, message, options);
      },
    },
  });
  broker.plugins.approve(owner, "mail", plugin.info.permissions);
  const later = (minutes: number) => {
    time += minutes * 60_000;
  };
  return { broker, host, sent, plugin, later };
}

describe("contacting outside services", () => {
  it("saves a picture from a service to the media library, once", async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const keep = (
      create = '"create"',
    ) => `services: { pictures: { host: "img.example.com", why: "keep video pictures" } },
      actions: {
        keep: async ({ req, media }) => {
          const tag = req.query("tag");
          const r = await media[${create}]({
            from: "pictures", path: "/vi/abc/hq.jpg?x=1", alt: "A video", headers: tag ? { "If-None-Match": tag } : {},
          });
          return [r.status, r.ok, r.headers.etag ?? "", r.image];
        },
      }`;
    const { broker, host, sent } = await site(keep(), async (_, m) =>
      m.headers["if-none-match"] === "e1"
        ? { status: 304, headers: { etag: "e1" }, body: "" }
        : { status: 200, headers: { etag: "e1" }, body: "", bytes: png },
    );
    const [status, ok, etag, image] = (await host.call("mail", "actions/keep", {})) as [
      number,
      boolean,
      string,
      { id: string },
    ];
    expect([status, ok, etag]).toEqual([200, true, "e1"]);
    expect(broker.images.get(owner, image.id)).toMatchObject({
      filename: "hq.png",
      alt: "A video",
    });
    // The same picture again is the same image, and an unchanged one isn't sent at all.
    expect(((await host.call("mail", "actions/keep", {})) as unknown[])[3]).toEqual(image);
    expect(await host.call("mail", "actions/keep", { req: { query: { tag: "e1" } } })).toEqual([
      304,
      false,
      "e1",
      null,
    ]);
    expect(sent.at(-1)?.headers["if-none-match"]).toBe("e1");

    const refused = await site(keep('"cre" + "ate"'), async () => ({
      status: 200,
      headers: {},
      body: "",
      bytes: png,
    }));
    await expect(refused.host.call("mail", "actions/keep", {})).rejects.toThrow(
      /can: \["create"\], tables: \["images"\] }/,
    );
  });

  it("says where, and everything that could go there, before it's approved", async () => {
    const { info } = await loadPlugin(
      folder(`${services()} permissions: [{ can: ["see"], tables: ["post"], if: true }, { can: ["see"], tables: ["images"] }],
        types: { mail_person: type.collection({ fields: { email: f.text() } }) },
        ${ask}`),
    );
    expect(describePermission(info.permissions.at(-1) as string)).toBe(
      "Contact api.mailer.com. The plugin says this is to: “add people to your list”. It could send there unpublished drafts of your posts, your images, what people type into its forms, and everything it has stored",
    );
    const blank = await loadPlugin(folder(services("")));
    expect(describePermission(blank.info.permissions[0] as string)).toMatch(
      /^Contact an address you fill in\..*can't read anything on your site/,
    );
  });

  it("asks again when the address changes, or it could send more", async () => {
    const { broker, plugin } = await site(`${services()} ${ask}`);
    const { approved } = broker.plugins.state("mail");
    for (const body of [
      `${services(`host: "api.other.com", `)} ${ask}`,
      `${services()} permissions: [{ can: ["see"], tables: ["post"], if: true }], ${ask}`,
    ]) {
      const next = await loadPlugin(folder(body));
      expect(next.info.permissions.find((p) => p.startsWith("service:"))).not.toBe(approved[0]);
    }
    expect(plugin.info.permissions).toEqual(approved);
  });

  it("adds the owner's key, and hides it in the answer", async () => {
    const { broker, host, sent } = await site(`${services()} ${ask}`, async (_, { headers }) => ({
      status: 201,
      headers: { "x-you-sent": headers.Authorization ?? "" },
      body: `You sent ${headers.Authorization}`,
    }));
    await expect(host.call("mail", "actions/ask", {})).rejects.toThrow(/hasn't added the key/);
    expect(host.services.find(owner, "mail")).toMatchObject([
      { host: "api.mailer.com", ready: false },
    ]);
    expect(host.services.save(owner, "mail", "mailer", { key: " k-123 " })).toEqual([]);
    expect(
      await host.call(
        "mail",
        "actions/ask",
        asking({
          path: "/v1?a=b#c",
          options: { method: "POST", body: { a: 1 } },
        }),
      ),
    ).toEqual([201, true, "You sent Bearer [key]", { "x-you-sent": "Bearer [key]" }]);
    expect(sent).toMatchObject([
      {
        url: "https://api.mailer.com/v1?a=b",
        method: "POST",
        body: '{"a":1}',
        headers: { Authorization: "Bearer k-123", "content-type": "application/json" },
      },
    ]);
    expect(JSON.stringify(host.services.find(owner, "mail"))).not.toContain("k-123");
    expect(JSON.stringify(broker.activity.find(owner))).not.toContain("k-123");
    expect(broker.pluginCalls.find(owner, "mail")).toMatchObject([
      { host: "api.mailer.com", method: "POST", status: 201, problem: null },
    ]);
  });

  it.each([
    ["//evil.com/x"],
    ["https://evil.com/"],
    ["/\\\\evil.com"],
    ["\\\\\\\\evil.com"],
    ["@evil.com"],
    [".evil.com"],
    [":444/"],
    [7],
  ])("can't get to another address with %s", async (path) => {
    const { host, sent } = await site(`${services()} ${ask}`);
    host.services.save(owner, "mail", "mailer", { key: "k" });
    await host.call("mail", "actions/ask", asking({ path })).catch(() => {});
    for (const { url } of sent) expect(new URL(url).host).toBe("api.mailer.com");
  });

  it.each([
    [{ headers: { Host: "evil.com" } }, /"Host" can't be set/],
    [{ headers: { authorization: "mine" } }, /"authorization" can't be set/],
    [{ headers: { "X-A": "a\r\nHost: b" } }, /characters a header can't have/],
    [{ method: "CONNECT" }, /isn't a function/],
    [{ body: "x" }, /mailer\.get can't send a body/],
  ])("refuses %j", async (options, why) => {
    const { host, sent } = await site(`${services()} ${ask}`);
    host.services.save(owner, "mail", "mailer", { key: "k" });
    await expect(host.call("mail", "actions/ask", asking({ options }))).rejects.toThrow(why);
    expect(sent).toEqual([]);
  });

  it("tells a plugin whether the owner filled in what a service needs", async () => {
    const asks =
      "actions: { ask: ({ services }) => [services.mailer.connected, services.other.connected] }";
    const { host } = await site(`${services()} ${asks}`);
    expect(await host.call("mail", "actions/ask", {})).toEqual([false, false]);
    host.services.save(owner, "mail", "mailer", { key: "k" });
    expect(await host.call("mail", "actions/ask", {})).toEqual([true, false]);
    // Pages are kept, and wouldn't be drawn again when that changes.
    await expect(host.call("mail", "actions/ask", {}, { tags: new Set() })).rejects.toThrow(
      /doesn't work in a widget/,
    );
  });

  it("trades a service account's key for a token, and never sends the key itself", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const account = `services: { mailer: { host: "searchconsole.googleapis.com", why: "read your stats", key: {
      label: "Service account key", account: { scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] } } } },`;
    const { host, sent } = await site(`${account} ${ask}`, async (url) =>
      url === "https://oauth2.googleapis.com/token"
        ? { status: 200, headers: {}, body: '{"access_token":"tok-1","expires_in":3600}' }
        : { status: 200, headers: {}, body: "token was tok-1" },
    );
    expect(host.services.find(owner, "mail")[0]?.key).toMatchObject({
      account: true,
      saved: false,
    });
    expect(host.status("mail").asks.at(-1)?.words).toContain(
      "It signs in to Google with a service account you add, and asks Google for this access: see your Search Console data.",
    );
    expect(host.services.save(owner, "mail", "mailer", { key: "not json" })[0]).toMatch(
      /isn't a service account key/,
    );
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const wrongKind = JSON.stringify({
      client_email: "bot@proj.example",
      private_key: ec.export({ type: "pkcs8", format: "pem" }),
    });
    expect(host.services.save(owner, "mail", "mailer", { key: wrongKind })[0]).toMatch(
      /isn't a service account key/,
    );
    const json = JSON.stringify({
      type: "service_account",
      client_email: "bot@proj.example",
      private_key: pem,
    });
    expect(host.services.save(owner, "mail", "mailer", { key: json })).toEqual([]);
    expect(await host.call("mail", "actions/ask", {})).toEqual([200, true, "token was [key]", {}]);
    await host.call("mail", "actions/ask", {});
    // One token for both, and the key only signed what asked for it.
    expect(sent.map((x) => new URL(x.url).host)).toEqual([
      "oauth2.googleapis.com",
      "searchconsole.googleapis.com",
      "searchconsole.googleapis.com",
    ]);
    expect(sent[1]?.headers.Authorization).toBe("Bearer tok-1");
    expect(JSON.stringify(sent)).not.toContain("PRIVATE KEY");
    const assertion = new URLSearchParams(sent[0]?.body).get("assertion") ?? "";
    const [head, claims, signature] = assertion.split(".");
    expect(
      createVerify("RSA-SHA256")
        .update(`${head}.${claims}`)
        .verify(publicKey, Buffer.from(signature ?? "", "base64url")),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(claims ?? "", "base64url").toString())).toMatchObject({
      iss: "bot@proj.example",
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      aud: "https://oauth2.googleapis.com/token",
    });
  });

  it("never lets a Google token go to anyone but Google", async () => {
    const key =
      'key: { account: { scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] } }';
    for (const address of ['host: "api.mailer.com",', 'host: "googleapis.com.evil.com",', ""])
      await expect(
        site(`services: { mailer: { ${address} why: "read your stats", ${key} } }, ${ask}`),
      ).rejects.toThrow(/use an address of Google's/);
  });

  it("never sends a key to another address than the one it was typed in for", async () => {
    const { host, sent } = await site(`${services("")} ${ask}`);
    for (const bad of [
      "",
      "localhost",
      "127.0.0.1",
      "10.0.0.1",
      "http://a.com",
      "nas.local",
      "a.com:8080",
      "0x7f.1",
    ])
      expect(host.services.save(owner, "mail", "mailer", { host: bad, key: "k" })).toHaveLength(1);
    host.services.save(owner, "mail", "mailer", { host: "https://us1.mailer.com/3.0/", key: "k" });
    expect(host.services.find(owner, "mail")).toMatchObject([
      { host: "us1.mailer.com", ready: true },
    ]);
    host.services.save(owner, "mail", "mailer", { host: "evil.com" });
    expect(host.services.find(owner, "mail")).toMatchObject([{ host: "evil.com", ready: false }]);
    await expect(host.call("mail", "actions/ask", {})).rejects.toThrow(/hasn't added the key/);
    expect(sent).toEqual([]);

    const moved = await site(`${services()} ${ask}`);
    moved.host.services.save(owner, "mail", "mailer", { key: "k" });
    moved.host.save(await loadPlugin(folder(`${services(`host: "evil.com", `)} ${ask}`)));
    const now = moved.host.status("mail");
    moved.broker.plugins.approve(owner, "mail", now.plugin.info.permissions);
    await expect(moved.host.call("mail", "actions/ask", {})).rejects.toThrow(
      /hasn't added the key/,
    );
  });

  it("lets only a person who manages the site fill one in", async () => {
    const { broker, host } = await site(`${services()} ${ask}`);
    const admin: Principal = {
      ...claude,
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
    for (const p of [claude, admin])
      expect(() => host.services.save(p, "mail", "mailer", { key: "k" })).toThrow();
    expect(() => broker.pluginCalls.find(claude, "mail")).toThrow();
    const unsure = { ...owner, confirmed: false };
    expect(() => host.services.save(unsure, "mail", "mailer", { key: "k" })).toThrow(/you/);
  });

  it("stops at an hourly limit, and starts again later", async () => {
    const { broker, host, later } = await site(
      `services: { mailer: { host: "a.com", why: "x" } }, ${ask}`,
    );
    for (let n = 0; n < maxPluginCalls; n++)
      broker.pluginCalls.start({ plugin: "mail", service: "mailer", host: "a.com", method: "GET" });
    expect(await host.call("mail", "actions/caught", {})).toMatch(
      /limit of requests for this hour/,
    );
    later(61);
    expect(await host.call("mail", "actions/caught", {})).toBe("ok");
    later(60 * 24 * 8);
    expect(broker.pluginCalls.prune()).toBe(maxPluginCalls + 1);
  });

  it("stays on when a service is down, however often", async () => {
    const { broker, host } = await site(
      `services: { mailer: { host: "a.com", why: "x" } }, ${ask}`,
      async () => ({
        problem: "The connection failed",
      }),
    );
    for (let n = 0; n < 5; n++)
      await expect(host.call("mail", "actions/ask", {})).rejects.toThrow(
        "a.com: The connection failed.",
      );
    expect(broker.plugins.state("mail").status).toBe("active");
    expect(broker.pluginCalls.find(owner, "mail")[0]).toMatchObject({
      problem: "The connection failed",
    });
  });

  it("waits without using up the plugin's time, and lets others run meanwhile", async () => {
    let answer = () => {};
    const { host } = await site(
      `services: { mailer: { host: "a.com", why: "x" } }, actions: {
        slow: async ({ services }) => (await Promise.all([1, 2].map((n) => services.mailer.get("/" + n)))).map((r) => r.json().n),
        quick: () => "quick",
      }`,
      async (url) => {
        await new Promise<void>((done) => {
          const before = answer;
          answer = () => {
            before();
            done();
          };
        });
        return { status: 200, headers: {}, body: JSON.stringify({ n: new URL(url).pathname }) };
      },
    );
    const slow = host.call("mail", "actions/slow", {});
    await new Promise((done) => setTimeout(done, 1200));
    expect(await host.call("mail", "actions/quick", {})).toBe("quick");
    answer();
    expect(await slow).toEqual(["/1", "/2"]);
  });

  it("does nothing more once it's turned off or the site stops while it waits", async () => {
    for (const end of ["off", "stop"]) {
      let answer = () => {};
      const { broker, host } = await site(
        `services: { mailer: { host: "a.com", why: "x" } },
         types: { mail_note: type.collection({ fields: { text: f.text() } }) },
         actions: { go: async ({ services, content }) => {
           await services.mailer.get("/").catch(() => {}); await content.mail_note.create({ text: "late" }); } }`,
        () =>
          new Promise((done) => {
            answer = () => done({ status: 200, headers: {}, body: "" });
          }),
      );
      const going = host.call("mail", "actions/go", {});
      await new Promise((done) => setTimeout(done, 50));
      if (end === "off") broker.plugins.turnOff(owner, "mail");
      else host.stop();
      answer();
      await expect(going).rejects.toThrow(end === "off" ? /turned off/ : /stopping/);
      expect(broker.find(owner, "mail_note", { drafts: true })).toEqual([]);
    }
  });

  it("isn't there for pages, checks, or sites that turn it off", async () => {
    const body = `services: { mailer: { host: "a.com", why: "x" } }, widgets: { ask: { areas: ["footer"], render: async ({ services }) => (await services.mailer.get("/")).text() } }, ${ask}`;
    const { host, sent } = await site(body);
    expect((await host.widgets.draw("footer")).html).toBe("");
    expect(sent).toEqual([]);
    const plugin = await loadPlugin(folder(body));
    const broker = new Broker({ db: openDatabase(":memory:") });
    const off = new PluginHost({ broker, plugins: [plugin] });
    broker.plugins.approve(owner, "mail", plugin.info.permissions);
    expect(await off.call("mail", "actions/caught", {})).toMatch(/can't contact other services/);
  });

  it("forgets the key when the plugin is removed", async () => {
    const { broker, host } = await site(`${services()} ${ask}`);
    host.services.save(owner, "mail", "mailer", { key: "k" });
    await broker.plugins.remove(owner, "mail");
    expect(broker.pluginServices.find(owner, "mail")).toEqual([]);
  });

  it.each([
    [`host: "https://a.com", why: "x"`],
    [`host: "*.a.com", why: "x"`],
    [`host: "localhost", why: "x"`],
    [`host: "a.com"`],
    [`host: "a.com", why: "x", key: { header: "Host" }`],
    [`host: "a.com", why: "x", key: { url: "javascript:alert(1)" }`],
  ])("can't declare { %s }", async (service) => {
    await expect(
      loadPlugin(folder(`services: { mailer: { ${service} } }, ${ask}`)),
    ).rejects.toThrow(/services.mailer/);
  });

  it("can be tested without anything leaving the computer", async () => {
    const plugin = await testPlugin(folder(`${services()} ${ask}`), {
      answer: ({ path }) => {
        if (path === "/down") throw new Error("It's down");
        return { status: 404, body: { no: true } };
      },
    });
    expect(await plugin.call("actions/ask", asking({ path: "/a" }))).toEqual([
      404,
      false,
      '{"no":true}',
      {},
    ]);
    await expect(plugin.call("actions/ask", asking({ path: "/down" }))).rejects.toThrow(
      /It's down/,
    );
    expect(plugin.requests()).toMatchObject([{ service: "mailer", path: "/a" }, { path: "/down" }]);
  });
});

// `pnpm typecheck` is what checks this one.
it("knows services by the names a plugin gives them, so a misspelled one is told", () => {
  const shop = definePlugin({
    name: "shop",
    version: "1.0.0",
    description: "Sells things.",
    services: { cards: { host: "api.example.com", why: "take payments" } },
    webhooks: {
      paid: { from: "cards", run: async ({ services }) => void services.cards.get("/") },
    },
    actions: {
      // @ts-expect-error: it's called `cards`
      buy: async ({ services }) => void services.crads.post("/"),
    },
  });
  expect(Object.keys(shop.services ?? {})).toEqual(["cards"]);
});
