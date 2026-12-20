import { expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

class Open extends Broker {
  kept() {
    return this.db.pluginMail.every().all();
  }
}

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const shop: Principal = { id: "plugin:shop", kind: "plugin", name: "shop", permissions: [] };

it("keeps only the address once a plugin's email is sent, to count what one person got", () => {
  const broker = new Open({ db: openDatabase(":memory:") });
  broker.principal(owner);
  const send = () =>
    broker.pluginMail.create(shop, "ann@example.com", "Receipt", "A mug", "receipts");
  // Email is off.
  expect(send()).toBe(false);
  broker.mail.save(owner, "secret", {
    host: "smtp.example.com",
    port: 465,
    password: "pw",
    fromAddress: "site@example.com",
    topics: [],
  });
  expect(send()).toBe(true);
  const mail = broker.pluginMail.take();
  expect(mail).toMatchObject({ to: "ann@example.com", text: "A mug", why: "receipts" });
  broker.pluginMail.sent(mail?.id ?? "", null);
  expect(broker.kept().map(({ email, subject, text }) => ({ email, subject, text }))).toEqual([
    { email: "ann@example.com", subject: "", text: "" },
  ]);
  for (let i = 0; i < 4; i++) expect(send()).toBe(true);
  expect(send()).toBe(false);
  expect(() =>
    broker.pluginMail.create(shop, "not an address", "Receipt", "A mug", "receipts"),
  ).toThrow(/isn't an email address/);
});
