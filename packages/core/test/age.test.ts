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

  it("opens a backup locked by the code ContentFlurry used before 0.30.0", async () => {
    // Made with a key used nowhere else.
    const file = Buffer.from(
      "YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IFgyNTUxOSAzMnFKalMwOGc0NnExN3d3QzNEZ2VYK3hHYW9RelZjNnNRMjNNQndac0J3CjIwVmJydVlqYStId1lleng2TVg3akoveGZNZVNwN01QVkNIV2E2cEhpRjgKLS0tIHVuanlBTHM1bk9QQ292d3E1TU1lSU1uS1NTWGZ0TDE4c3YxY0UrUnNJajQK0AETFO0bCx7lYMBu87YWf+OXBok6P4tFlwtVlFN4O+ceS4JjxLTrM93uEQBYWOlT4pw/OMx/3maRKvE=",
      "base64",
    );
    const key = "AGE-SECRET-KEY-1SQ2M072KWSDWDUWCZYPXS3NEXK4FXH224XJ9MPGWKVXHE0FNC4NS2FXFZD";
    expect((await all(ageDecrypt(cut(file, 5), key))).toString()).toBe(
      "A backup made before 0.30.0",
    );
  });

  it("says when reading the file failed, rather than blaming the key", async () => {
    const keys = await newAgeKeys();
    const lost = new Error("The connection was lost");
    async function* broken() {
      yield Buffer.from("age-encryption.org/v1\n");
      throw lost;
    }
    await expect(all(ageDecrypt(broken(), keys.identity))).rejects.toBe(lost);
  });

  it("locks and opens files of any size", async () => {
    const keys = await newAgeKeys();
    for (const size of [0, 1, 65_535, 65_536, 65_537, 131_072, 300_000]) {
      const plain = randomBytes(size);
      const locked = await all(ageEncrypt(cut(plain), keys.recipient));
      expect(plain.equals(await all(ageDecrypt(cut(locked), keys.identity)))).toBe(true);
    }
  });

  it("refuses another key, and a file that was changed, cut short or added to", async () => {
    const keys = await newAgeKeys();
    const locked = await all(ageEncrypt(cut(randomBytes(140_000)), keys.recipient));
    const open = (file: Buffer, key = keys.identity) => all(ageDecrypt(cut(file), key));
    await expect(open(locked, (await newAgeKeys()).identity)).rejects.toThrow(AgeError);
    for (const at of [40, 100, 190, 1000, locked.length - 1]) {
      const bad = Buffer.from(locked);
      bad.writeUInt8(bad.readUInt8(at) ^ 1, at);
      await expect(open(bad)).rejects.toThrow(AgeError);
    }
    for (const end of [0, 50, 200, locked.length - 1, locked.length - 8944])
      await expect(open(locked.subarray(0, end))).rejects.toThrow(AgeError);
    await expect(open(Buffer.concat([locked, Buffer.of(0)]))).rejects.toThrow(AgeError);
  });

  it("notices a typing mistake in a key, and ignores spaces and line breaks", async () => {
    const { identity, recipient } = await newAgeKeys();
    expect(
      await recipientOf(` ${identity.slice(0, 30)}\n${identity.slice(30).toLowerCase()}`),
    ).toBeNull();
    expect(await recipientOf(` ${identity.slice(0, 30)}\n ${identity.slice(30)} `)).toBe(recipient);
    const last = identity.at(-1) === "Q" ? "P" : "Q";
    expect(await recipientOf(identity.slice(0, -1) + last)).toBeNull();
    expect(await recipientOf(recipient)).toBeNull();
  });
});
