import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Limit } from "@contentflurry/limits";
import { increment, type Records } from "@contentflurry/query";

/** How long a code and its link work, and how many wrong tries a code allows. */
export const codeMinutes = 10;
const codeTries = 5;
/** Eight digits: with the limits on tries and on codes, guessing one isn't practical. */
export const codeLength = 8;

/** Whom an email was for, once someone showed that they got it. */
export interface Proven {
  email: string;
  personId: string | null;
}

interface Sent {
  /** Goes to the browser that asked. The code only works together with it. */
  handle: string;
  /** Goes in the email, to type in. */
  code: string;
  /** Goes in the email, in a link. It works in any browser. */
  link: string;
}

/** A code and link sent by email, as it's kept. `id`, `link` and `code` are hashes. */
export interface CodeRow {
  id: string;
  link: string;
  purpose: string;
  email: string;
  personId: string | null;
  code: string;
  tries: number;
  expiresAt: string;
}

interface Options {
  /** Whoever hands these out decides who may ask for them. */
  codes: Records<CodeRow>;
  now: () => string;
  /** Someone typed too many wrong codes in a row. */
  guessed: (ip: string) => void;
  /** How a handle, link or address is hashed before it's stored or counted. */
  hash: (text: string) => string;
  /**
   * The error to throw: a code that isn't right, one that's used up or ran out, or too many asked for
   * (`wait` says how long, such as "an hour").
   */
  refuse: (why: "wrong" | "gone" | "tooMany", wait?: string) => Error;
}

const minute = 60_000;
/** The most codes for one address, so nobody can fill a stranger's mailbox from here. */
const perAddress = [
  { most: 1, within: minute, wait: "a minute" },
  { most: 5, within: 60 * minute, wait: "an hour" },
  { most: 15, within: 1440 * minute, wait: "a day" },
];

/**
 * Showing that a mailbox is yours, for one list of people. One email has a code to type in and a link
 * to press, and either uses up both. Like `SignIns`, it doesn't decide who may do what with them.
 */
export class EmailCodes {
  readonly #codes: Options["codes"];
  readonly #now: () => string;
  readonly #guessed: (ip: string) => void;
  readonly #hash: Options["hash"];
  readonly #refuse: Options["refuse"];
  // Counted in memory, and only by hash, so what people typed isn't kept just to limit them.
  readonly #sent = perAddress.map((l) => ({
    ...l,
    counter: new Limit({ most: l.most, minutes: l.within / minute }),
  }));
  readonly #asked = new Limit({ most: 30, minutes: 60 });
  readonly #strangers = new Limit({ most: 200, minutes: 60 });

  constructor({ codes, now, guessed, hash, refuse }: Options) {
    this.#codes = codes;
    this.#now = now;
    this.#guessed = guessed;
    this.#hash = hash;
    this.#refuse = refuse;
  }

  /**
   * Refuse when this address, or whoever is asking, has had too many. Otherwise count one more.
   * Addresses without an account share a limit too, so a flood of made-up ones ends.
   */
  limit(email: string, ip: string, stranger = false): void {
    const now = Date.parse(this.#now());
    const key = this.#hash(email);
    const full = this.#sent.find((l) => l.counter.full(key, now));
    // Without a visitor's address, everyone would share one limit, so there's none.
    const many =
      (ip !== "local" && this.#asked.full(ip, now)) ||
      (stranger && this.#strangers.full("all", now));
    const wait = full?.wait ?? (many ? "an hour" : null);
    if (wait) throw this.#refuse("tooMany", wait);
    for (const { counter } of this.#sent) counter.add(key, now);
    this.#asked.add(ip, now);
    if (stranger) this.#strangers.add("all", now);
  }

  /** A new code and link for an address. The ones before stop working, so only the latest email counts. */
  make(purpose: string, email: string, personId: string | null = null): Sent {
    const handle = randomBytes(32).toString("base64url");
    const link = randomBytes(32).toString("base64url");
    const code = String(randomInt(10 ** codeLength)).padStart(codeLength, "0");
    this.#codes.remove({ email, purpose });
    this.#codes.create({
      id: this.#hash(handle),
      link: this.#hash(link),
      purpose,
      email,
      personId,
      code: hashCode(handle, code),
      tries: 0,
      expiresAt: new Date(Date.parse(this.#now()) + codeMinutes * minute).toISOString(),
    });
    return { handle, code, link };
  }

  /** Check a typed code and use it up. Wrong ones count, and the last one allowed ends it. */
  useCode(purpose: string, handle: string, typed: string, ip: string): Proven {
    const which = { id: this.#hash(handle), purpose, expiresAt: this.#open() };
    const row = this.#codes.get(which);
    if (!row) throw this.#refuse("gone");
    if (!same(row.code, hashCode(handle, typed.replace(/\D/g, "")))) {
      if (row.tries + 1 >= codeTries) {
        this.#codes.remove(which);
        this.#guessed(ip);
        throw this.#refuse("gone");
      }
      this.#codes.update(which, { tries: increment(1) });
      throw this.#refuse("wrong");
    }
    this.#codes.remove(which);
    return row;
  }

  /** Whom a link is for, without using it: mail programs open links to check them. */
  readLink(purpose: string, link: string): Proven | null {
    return this.#codes.get(this.#byLink(purpose, link));
  }

  useLink(purpose: string, link: string): Proven {
    const row = this.readLink(purpose, link);
    if (!row) throw this.#refuse("gone");
    this.#codes.remove(this.#byLink(purpose, link));
    return row;
  }

  /** Make every code and link for an address stop working. */
  forget(email: string): void {
    this.#codes.remove({ email });
  }

  /** Remove the ones that have run out. Returns how many. */
  prune(): number {
    return this.#codes.remove({ expiresAt: { $lte: this.#now() } });
  }

  #byLink(purpose: string, link: string) {
    return { link: this.#hash(link), purpose, expiresAt: this.#open() };
  }

  #open() {
    return { $gt: this.#now() };
  }
}

/** Codes are short, so they're hashed with the browser's own secret, which the database doesn't hold. */
const hashCode = (handle: string, code: string) =>
  createHmac("sha256", handle).update(code).digest("hex");
const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
