import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import {
  commentLength,
  commentNameLength,
  type Row,
  type ShownComment,
  type StaffRole,
} from "./types.ts";

export const stop = (reason: string) => new ContentFlurryError("CF-COM001", { reason });
export const tagOf = (documentId: string) => `comments:${documentId}`;
export const hasAddress = (text: string) =>
  /https?:\/\/|\bwww\.|\b[a-z0-9-]{2,63}\.(com|net|org|info|biz|io|co|shop|xyz|online|site|ru|cn|top)\b/i.test(
    text,
  );

// Characters that can't be seen, or that turn the direction of text around and so hide what it says.
// Two that join letters and emoji stay.
const unseen = /(?![\n\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const clean = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(unseen, "");

/** A name on one line, without characters that can't be seen. */
export const plainName = (raw: string): string => clean(raw).replace(/\s+/g, " ").trim();

// Line by line: a pattern that looks for spaces before a line's end takes seconds on many of them.
export const tidy = (raw: string): string =>
  clean(raw)
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The text of a comment, tidied, or why it can't be one. */
export function textOf(raw: string): string {
  const text = tidy(raw);
  if (!text) throw stop("write something first");
  if (text.length > commentLength)
    throw stop(
      `it's ${text.length.toLocaleString("en")} characters long, and the most is ${commentLength.toLocaleString("en")}. Make it shorter`,
    );
  return text;
}

export function nameOf(raw: string): string {
  const name = plainName(raw);
  if (name.length > commentNameLength)
    throw stop(`the name is too long. The most is ${commentNameLength} characters`);
  // Everyone would see it, and it's easily typed into the wrong box.
  if (/\S@\S/.test(name))
    throw stop(
      "the name looks like an email address, and everyone would see it. Type a name, or leave it empty",
    );
  if (hasAddress(name))
    throw stop("the name can't be a web address. Type a name, or leave it empty");
  return name;
}

export const roleOf = (r: Row): StaffRole | null => (r.staff ? (r.staffRole ?? "team") : null);
export const gone = (id: string, at: string): ShownComment => ({
  id,
  name: "",
  text: "",
  at,
  staff: false,
  role: null,
  edited: false,
  removed: true,
});
