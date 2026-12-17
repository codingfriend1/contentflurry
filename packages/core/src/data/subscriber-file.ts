import { isMailAddress } from "./mail.ts";

/** What a file with a list of people has in it. */
export interface AddressFile {
  /** Who to add: in lowercase, each once. */
  emails: string[];
  /** Who doesn't want or get emails any more, by what the file says about them, such as `unsubscribed`. */
  leftOut: Record<string, number>;
  /** Those of them who stopped, or whose address doesn't work any more. */
  stopped: string[];
  /** Rows without an address that could work. */
  unreadable: number;
}

/** One way to write an address. Null if it isn't one, or if a spreadsheet would run it as a formula. */
export const addressOf = (raw: string): string | null => {
  const email = raw.trim().toLowerCase();
  return isMailAddress(email) && /^[\p{L}\p{N}_]/u.test(email) ? email : null;
};

/** What services call someone who still gets emails. */
const stillOn = new Set(["", "subscribed", "active", "confirmed"]);
/** And someone who never should again. */
const isOver = /^(unsub|opt(ed)?[ _-]?out|bounced|clean|spam|complain)/;
const isNo = (v: string) => /^(|0|no|false|null|-)$/i.test(v);

/**
 * Read a list that another newsletter service exported, whatever it calls its columns. A column named
 * “status” says who still gets emails, and so does one with the time someone unsubscribed. Someone can
 * be there once for each list they were on: if any row says they stopped, they're left out.
 */
export function readAddresses(text: string): AddressFile {
  const rows = parseCsv(text);
  const first = rows[0] ?? [];
  const hasHeader = !first.some(addressOf);
  const header = hasHeader ? first.map((h) => h.trim().toLowerCase()) : [];
  const people = hasHeader ? rows.slice(1) : rows;
  const column = emailColumn(header, people);
  const statuses = header.flatMap((h, i) => (/\bstatus\b/.test(h) ? [i] : []));
  const stopped = header.flatMap((h, i) =>
    /^(unsub|clean|bounced|opt(ed)?[ _-]?out)/.test(h) ? [i] : [],
  );

  const wanted = new Map<string, string>();
  let unreadable = 0;
  for (const row of people) {
    const email = addressOf(row[column] ?? "");
    if (!email) {
      unreadable++;
      continue;
    }
    const cell = (i: number) => (row[i] ?? "").trim().toLowerCase();
    const why =
      statuses.map(cell).find((s) => !stillOn.has(s)) ??
      (stopped.some((i) => !isNo(cell(i))) ? "unsubscribed" : "");
    wanted.set(email, wanted.get(email) || why);
  }
  const leftOut: Record<string, number> = {};
  for (const why of wanted.values()) if (why) leftOut[why] = (leftOut[why] ?? 0) + 1;
  return {
    emails: [...wanted].flatMap(([email, why]) => (why ? [] : [email])),
    leftOut,
    stopped: [...wanted].flatMap(([email, why]) => (isOver.test(why) ? [email] : [])),
    unreadable,
  };
}

/** The column with the most addresses in it, and of those the one that's named for it. */
function emailColumn(header: string[], rows: string[][]): number {
  const width = Math.max(header.length, ...rows.slice(0, 200).map((r) => r.length), 1);
  const score = (i: number) =>
    rows.slice(0, 200).filter((r) => addressOf(r[i] ?? "")).length +
    (/e-?mail/.test(header[i] ?? "") ? 0.5 : 0);
  return Array.from({ length: width }, (_, i) => i).reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** Rows of cells, separated by commas, semicolons or tabs. Empty lines are left out. */
function parseCsv(raw: string): string[][] {
  const text = raw.replace(/^﻿/, "");
  const line = /^[^\r\n]*/.exec(text)?.[0] ?? "";
  const count = (ch: string) => line.split(ch).length;
  const comma = [",", ";", "\t"].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[i++];
      else quoted = false;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === comma) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  endRow();
  return rows;
}
