import { expect, it } from "vitest";
import { isMailAddress, letterBody, oneLine, smtpSender } from "../src/index.ts";

const account = {
  host: "127.0.0.1",
  port: 465,
  username: "me",
  password: "secret",
  fromName: "Garden",
  fromAddress: "me@garden.example",
};

it("takes one plain address, never a list or a name", () => {
  expect(isMailAddress("ana@garden.example")).toBe(true);
  for (const wrong of ["ana@garden.example, bo@garden.example", "Ana <ana@garden.example>", "ana"])
    expect(isMailAddress(wrong), wrong).toBe(false);
  expect(oneLine("Hello\r\nBcc: someone", 100)).toBe("Hello Bcc: someone");
});

it("writes the same words as text and as HTML, with the HTML escaped", () => {
  const { text, html } = letterBody({
    to: "ana@garden.example",
    subject: "New <post>",
    paragraphs: ["<script>alert(1)</script>"],
    link: { label: "Read it", url: "https://garden.example/a?b=1&c=2" },
  });
  expect(text).toContain("<script>alert(1)</script>");
  expect(text).toContain("Read it: https://garden.example/a?b=1&c=2");
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("b=1&amp;c=2");
});

it("never sends to a mail server on this computer or its network", async () => {
  const send = smtpSender();
  expect(await send(account, { to: "ana@garden.example", subject: "Hi", paragraphs: ["Hi"] })).toBe(
    "The mail server's address leads to this computer or a private network",
  );
  expect(await send(account, { to: "not an address", subject: "Hi", paragraphs: [] })).toBe(
    "That isn't an email address",
  );
});
