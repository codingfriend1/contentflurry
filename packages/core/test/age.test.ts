import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AgeError, ageDecrypt, ageEncrypt, recipientOf } from "../src/index.ts";
import { newAgeKeys } from "../src/security/age.ts";

const all = async (parts: AsyncIterable<Uint8Array>) => {
  const found: Uint8Array[] = [];
  for await (const p of parts) found.push(p);
  return Buffer.concat(found);
};
async function* cut(data: Buffer, size = 1000) {
  for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size);
}

describe("the age format", () => {
  it("opens a file made by the official library", async () => {
    // Made with age-encryption (typage), with a key used nowhere else.
    const file = Buffer.from(
      "YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IFgyNTUxOSBPZDRnVjJzNDRGR1V2dHFMSEVkQ1lraHV5QnR4NXljR1BVMzRJVm52V3hjClRGaFRhSnVPS0ZXT3duTmVJL3BLdUU3TjhTdERGbTBSSVkvZUlQUUxpb2cKLS0tIHRSMk1ocUxsMWVpTUhvSDBqMUFBOEtyTlhuRnFSVkJLdGE0TU5aWHJrU1kKYG7wfqFZnDoNllJzGcyALc9fHzhn05PI97x5ZEbFyjYr0tedJl14ZmKnsxphtw==",
      "base64",
    );
    const key = "AGE-SECRET-KEY-1T8DVNJ9FTGUKQSCU35AY9PMVY5YHKA9J8YYPQ3LG9823JGV47ZCS8PXCFH";
    expect((await all(ageDecrypt(cut(file, 7), key))).toString()).toBe("Hello from age");
  });

  it("locks and opens files of any size", async () => {
    const keys = newAgeKeys();
    for (const size of [0, 1, 65_535, 65_536, 65_537, 131_072, 300_000]) {
      const plain = randomBytes(size);
      const locked = await all(ageEncrypt(cut(plain), keys.recipient));
      expect(plain.equals(await all(ageDecrypt(cut(locked), keys.identity)))).toBe(true);
    }
  });

  it("refuses another key, and a file that was changed, cut short or added to", async () => {
    const keys = newAgeKeys();
    const locked = await all(ageEncrypt(cut(randomBytes(140_000)), keys.recipient));
    const open = (file: Buffer, key = keys.identity) => all(ageDecrypt(cut(file), key));
    await expect(open(locked, newAgeKeys().identity)).rejects.toThrow(AgeError);
    for (const at of [40, 100, 190, 1000, locked.length - 1]) {
      const bad = Buffer.from(locked);
      bad.writeUInt8(bad.readUInt8(at) ^ 1, at);
      await expect(open(bad)).rejects.toThrow(AgeError);
    }
    for (const end of [0, 50, 200, locked.length - 1, locked.length - 8944])
      await expect(open(locked.subarray(0, end))).rejects.toThrow(AgeError);
    await expect(open(Buffer.concat([locked, Buffer.of(0)]))).rejects.toThrow(AgeError);
  });

  it("notices a typing mistake in a key, and ignores spaces and line breaks", () => {
    const { identity, recipient } = newAgeKeys();
    expect(
      recipientOf(` ${identity.slice(0, 30)}\n${identity.slice(30).toLowerCase()}`),
    ).toBeNull();
    expect(recipientOf(` ${identity.slice(0, 30)}\n ${identity.slice(30)} `)).toBe(recipient);
    const last = identity.at(-1) === "Q" ? "P" : "Q";
    expect(recipientOf(identity.slice(0, -1) + last)).toBeNull();
    expect(recipientOf(recipient)).toBeNull();
  });
});
