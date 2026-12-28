import { expect, it } from "vitest";
import { checkToken, open, sameText, seal, sign, signedToken, verify } from "../src/index.ts";

it("opens what it sealed, only with the same secret and purpose", () => {
  const sealed = seal("secret", "pässword", "mail");
  expect(open("secret", sealed, "mail")).toBe("pässword");
  expect(open("other", sealed, "mail")).toBeNull();
  expect(open("secret", sealed, "storage")).toBeNull();
  expect(seal("secret", "pässword", "mail")).not.toBe(sealed);
  const changed = Buffer.from(sealed, "base64");
  changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
  expect(open("secret", changed.toString("base64"), "mail")).toBeNull();
  for (const bad of ["", "x", sealed.slice(0, 20)]) expect(open("secret", bad, "mail")).toBeNull();
});

it("makes tokens that work until their time, for one purpose and one subject", () => {
  const token = signedToken("secret", "preview", "1", 1000);
  expect(checkToken("secret", "preview", "1", token, 1000)).toBe(true);
  expect(checkToken("secret", "preview", "1", token, 1001)).toBe(false);
  expect(checkToken("secret", "preview", "2", token, 1000)).toBe(false);
  expect(checkToken("secret", "stop", "1", token, 1000)).toBe(false);
  expect(checkToken("secret", "preview", "1", token.replace("1000", "9000"), 1000)).toBe(false);
  for (const bad of ["", ".", "1000", "x.y"])
    expect(checkToken("secret", "preview", "1", bad, 0)).toBe(false);
});

it("compares any two texts, also when only their bytes differ in number", () => {
  expect(verify("secret", "hello", sign("secret", "hello"))).toBe(true);
  expect(sameText("abc", "abc")).toBe(true);
  expect(sameText("abc", "abd")).toBe(false);
  expect(sameText("abc", "abé")).toBe(false);
});
