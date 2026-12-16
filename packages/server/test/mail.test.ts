import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, type MailAccount, mailTopics, readEnv } from "@contentflurry/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";
import { type Letter, letterBody, ownerLetter, smtpSender } from "../src/mail.ts";

let key: string;
let cert: string;
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "cf-cert-"));
  const at = (f: string) => join(dir, f);
  execFileSync(
    "openssl",
    `req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout ${at("k")} -out ${at("c")}`.split(
      " ",
    ),
    { stdio: "ignore" },
  );
  key = readFileSync(at("k"), "utf8");
  cert = readFileSync(at("c"), "utf8");
});

const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** A pretend mail server: just enough SMTP to take a message, and it remembers everything said to it. */
async function mailServer(
  options: { startTls?: boolean; password?: string; refuse?: string } = {},
) {
  const { startTls = true, password = "right", refuse } = options;
  const heard: { line: string; encrypted: boolean }[] = [];
  const messages: string[] = [];
  const talk = (socket: Socket, encrypted: boolean) => {
    let buffer = "";
    let inMessage = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    socket.on("error", () => {});
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const end = inMessage ? buffer.indexOf("\r\n.\r\n") : buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + (inMessage ? 5 : 2));
        if (inMessage) {
          messages.push(line);
          inMessage = false;
          say("250 Taken");
          continue;
        }
        heard.push({ line, encrypted });
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          say("250-localhost");
          if (startTls && !encrypted) say("250-STARTTLS");
          say("250 AUTH PLAIN");
        } else if (verb === "STARTTLS") {
          if (!startTls) {
            say("502 No");
            continue;
          }
          say("220 Go");
          socket.off("data", onData);
          talk(new TLSSocket(socket, { isServer: true, key, cert }), true);
          return;
        } else if (verb === "AUTH") {
          const given = Buffer.from(line.split(" ")[2] ?? "", "base64")
            .toString()
            .split("\0")[2];
          say(given === password ? "235 Welcome" : "535 Wrong");
        } else if (verb === "RCPT" && refuse) say(refuse);
        else if (verb === "DATA") {
          inMessage = true;
          say("354 Go on");
        } else if (verb === "QUIT") {
          say("221 Bye");
          socket.end();
        } else say("250 OK");
      }
    };
    socket.on("data", onData);
  };
  const open = new Set<Socket>();
  const server = createServer((socket) => {
    open.add(socket);
    talk(socket, false);
    socket.write("220 localhost\r\n");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closing.push(() => {
    for (const s of open) s.destroy();
    server.close();
  });
  return { heard, messages, port: (server.address() as AddressInfo).port };
}

const account = (port: number, change: Partial<MailAccount> = {}): MailAccount => ({
  host: "localhost",
  port,
  username: "me",
  password: "right",
  fromAddress: "me@site.example",
  fromName: "My site",
  notifyTo: "me@site.example",
  topics: [],
  signIn: false,
  problem: null,
  sentAt: null,
  ...change,
});
const letter: Letter = {
  to: "sam@there.example",
  subject: "Hello",
  paragraphs: ["First & <b>second</b>"],
  link: { label: "Open", url: "https://site.example/admin?a=1&b=2" },
};
const sender = () => smtpSender({ allowed: () => true, ca: cert, timeoutMs: 3000 });

describe("sending", () => {
  it("encrypts before it says anything private, and gives nothing away in the headers", async () => {
    const server = await mailServer();
    expect(await sender()(account(server.port), letter)).toBeNull();
    const open = server.heard.filter((h) => !h.encrypted).map((h) => h.line.split(" ")[0]);
    expect(open).toEqual(["EHLO", "STARTTLS"]);
    expect(server.heard[0]?.line).toBe("EHLO site.example");
    const [message = ""] = server.messages;
    expect(message).toMatch(/^Auto-Submitted: auto-generated/m);
    expect(message).toContain("From: My site <me@site.example>");
    expect(message).not.toMatch(/X-Mailer|nodemailer/i);
    expect(message).not.toContain("<b>second</b></p>");
  });

  it("never sends the password to a server that can't encrypt", async () => {
    const server = await mailServer({ startTls: false });
    expect(await sender()(account(server.port), letter)).toMatch(/encrypted connection/);
    expect(server.heard.some((h) => h.line.startsWith("AUTH"))).toBe(false);
    expect(server.messages).toEqual([]);
  });

  it("doesn't trust a certificate nobody vouches for", async () => {
    const server = await mailServer();
    const send = smtpSender({ allowed: () => true, timeoutMs: 3000 });
    expect(await send(account(server.port), letter)).toMatch(/certificate/);
    expect(server.heard.some((h) => h.line.startsWith("AUTH"))).toBe(false);
  });

  it("won't connect to this computer or its network", async () => {
    const server = await mailServer();
    expect(await smtpSender({ ca: cert })(account(server.port), letter)).toMatch(/private network/);
    expect(server.heard).toEqual([]);
  });

  it("says what went wrong in plain words, without the server's own", async () => {
    const wrong = await mailServer({ password: "other" });
    expect(await sender()(account(wrong.port), letter)).toMatch(/app password/);
    const refuses = await mailServer({ refuse: "550 no such user sam@there.example" });
    const problem = await sender()(account(refuses.port), letter);
    expect(problem).toMatch(/refused one of the addresses/);
    expect(problem).not.toContain("sam@");
    expect(await sender()(account(1), letter)).toMatch(/connection/);
    expect(await sender()(account(1), { ...letter, to: "a@b.example, c@d.example" })).toMatch(
      /isn't an email address/,
    );
  });

  it("can't be given a second recipient or header through a subject or name", async () => {
    const server = await mailServer();
    const nasty = "Hi\r\nBcc: all@evil.example\r\n\r\nBody";
    expect(
      await sender()(account(server.port, { fromName: nasty }), { ...letter, subject: nasty }),
    ).toBeNull();
    expect(server.messages[0]?.split("\r\n\r\n")[0]).not.toMatch(/^Bcc:/m);
    expect(server.heard.filter((h) => h.line.startsWith("RCPT"))).toHaveLength(1);
  });

  it("writes the same words as text and as safe HTML, and merges what's waiting", () => {
    const body = letterBody(letter);
    expect(body.text).toContain("First & <b>second</b>");
    expect(body.html).toContain("First &amp; &lt;b&gt;second&lt;/b&gt;");
    expect(body.html).not.toContain("<img");
    const wait = (subject: string) => ({
      id: "1",
      topic: "plugin" as const,
      subject,
      text: "T",
      path: "/admin/plugins",
      at: "",
    });
    const site = { name: "Mine", url: "https://mine.example" };
    expect(ownerLetter("a@b.example", [wait("One")], site)).toMatchObject({
      subject: "One (Mine)",
      link: { url: "https://mine.example/admin/plugins" },
    });
    const both = ownerLetter("a@b.example", [wait("One"), wait("Two")], site);
    expect(both.subject).toBe("2 messages from Mine");
    expect(both.paragraphs.join()).toMatch(/One[\s\S]*Two/);
  });
});

describe("email in the admin", () => {
  async function site(options: SiteOptions = {}) {
    const dir = mkdtempSync(join(tmpdir(), "cf-mailsite-"));
    writeFileSync(join(dir, "contentflurry.config.ts"), "export default {};\n");
    const sent: Letter[] = [];
    const logs: string[] = [];
    let answer: string | null = null;
    const s = await createSite(
      dir,
      readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
      createLogger({ sink: (line) => void logs.push(line) }),
      {
        noBackups: true,
        sendMail: async (_account, l) => {
          sent.push(l);
          return answer;
        },
        ...options,
      },
    );
    closing.push(() => s.close());
    const link = new URL(createLoginLink(s.secret, "http://localhost"));
    const signin = await s.app.request(link.pathname + link.search);
    const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const get = async (path: string) => {
      const res = await s.app.request(path, { headers: { cookie } });
      return { status: res.status, text: await res.text() };
    };
    const csrf = /name="_csrf" value="([^"]+)"/.exec((await get("/admin/people/invite")).text)?.[1];
    const post = async (path: string, fields: Record<string, string | string[]>) => {
      const body = new URLSearchParams({ _csrf: csrf ?? "" });
      for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
      const res = await s.app.request(path, {
        method: "POST",
        headers: { cookie },
        body,
      });
      return { status: res.status, to: res.headers.get("location"), text: await res.text() };
    };
    const setUp = () =>
      post("/admin/email", {
        provider: "gmail",
        from: "me@gmail.example",
        password: "abcd efgh ijkl mnop",
        name: "Mine",
        topic: Object.keys(mailTopics),
      });
    return {
      ...s,
      dir,
      get,
      post,
      sent,
      logs,
      setUp,
      fail: (why: string | null) => {
        answer = why;
      },
    };
  }

  it("is set up with a test, and the password is never shown again", async () => {
    const s = await site();
    expect((await s.get("/admin/email")).text).toContain("doesn't send email yet");
    expect((await s.get("/admin/people/invite")).text).toContain("Nothing is emailed");
    // Where the "Confirm it's you" page sends you on to.
    expect((await s.post("/admin/email/edit", {})).text).toContain("Your mail account");
    const saved = await s.setUp();
    expect(saved.to).toBe("/admin/email?tested");
    expect(s.sent).toMatchObject([{ to: "me@gmail.example" }]);
    expect(s.broker.mailAccount(s.secret)).toMatchObject({
      host: "smtp.gmail.com",
      port: 587,
      password: "abcdefghijklmnop",
    });
    for (const path of ["/admin/email?tested", "/admin/email/edit"])
      expect((await s.get(path)).text).not.toMatch(/abcd ?efgh/);
    expect(s.logs.join()).not.toMatch(/abcd ?efgh|me@gmail/);

    s.fail("The mail server didn't answer in time");
    await s.post("/admin/email/test", {});
    expect((await s.get("/admin/email")).text).toContain("answer in time");
    expect((await s.get("/admin")).text).toContain("Email isn't going out");
    await s.post("/admin/email/off", {});
    expect((await s.get("/admin/email")).text).toContain("doesn't send email yet");
  });

  it("emails an invite without keeping the address, and still shows the link if it fails", async () => {
    const s = await site();
    await s.setUp();
    const invite = { name: "Sam", role: "writer", email: "sam@there.example" };
    const page = await s.post("/admin/people/invite", invite);
    expect(page.text).toContain("We emailed the link to sam@there.example");
    const link = s.sent[1]?.link?.url ?? "";
    expect(link).toMatch(/\/admin\/invite\/[\w-]/);
    expect(page.text).toContain(link);
    expect((await s.app.request(new URL(link).pathname)).status).toBe(200);

    s.fail("The mail server refused the message (550)");
    const failed = await s.post("/admin/people/invite", { ...invite, name: "Al" });
    expect(failed.text).toContain("The email didn't go out.");
    expect(failed.text).toContain("/admin/invite/");

    // One address being refused doesn't mean email is broken.
    expect((await s.get("/admin/email")).text).not.toContain("Not working");
    const before = s.sent.length;
    expect(
      (await s.post("/admin/people/invite", { ...invite, email: "a@b.example,c@d.example" }))
        .status,
    ).toBe(400);
    expect(s.sent).toHaveLength(before);

    expect(JSON.stringify(s.broker.activity(ownerPrincipal, {}))).not.toContain("sam@there");
    expect(s.logs.join()).not.toContain("sam@there");
    const data = ["site.db", "site.db-wal"].map((f) => {
      try {
        return readFileSync(join(s.dir, "data", f)).toString("latin1");
      } catch {
        return "";
      }
    });
    expect(data.join("")).toContain("smtp.gmail.com");
    expect(data.join("")).not.toContain("sam@there");
  });

  it("asks who it is first when that was a while ago, and never sends a typed password back", async () => {
    const s = await site();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60 * 60_000 });
    try {
      const opened = await s.get("/admin/email/edit");
      expect(opened.status).toBe(403);
      expect(opened.text).toContain("Confirm it's you");
      const saved = await s.setUp();
      expect(saved.status).toBe(403);
      expect(saved.text).toContain("Confirm it's you");
      expect(saved.text).not.toMatch(/abcd ?efgh/);
      expect(s.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("isn't offered where a visitor could email anyone", async () => {
    const s = await site({ noMail: true });
    expect((await s.get("/admin/email")).status).toBe(404);
    expect((await s.get("/admin/email/edit")).status).toBe(404);
    expect((await s.post("/admin/email", { provider: "gmail" })).status).toBe(404);
    expect((await s.get("/admin/people/invite")).text).not.toContain('name="email"');
    await s.post("/admin/people/invite", { name: "Sam", role: "writer", email: "x@y.example" });
    expect(s.sent).toEqual([]);
  });
});
