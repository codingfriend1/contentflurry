import { type NewPasskey, type PasskeyStore, Passkeys } from "@contentflurry/authentication";
import { problemFor } from "@contentflurry/errors";
import { Limit } from "@contentflurry/limits";
import { onlyValues } from "@contentflurry/query/compare";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { from, json, problem } from "./session.ts";

/** Which list of people it's for, and what happens once a passkey turned out to be right. */
interface PasskeyRequestOptions {
  /** Where the browser sends its answers, such as `/admin/passkey`. */
  path: string;
  /** Remembers which question this browser is answering. */
  cookie: string;
  store: PasskeyStore;
  now: () => number;
  originOf: (c: Context) => string;
  /** What the person's device calls the site. */
  site: () => string;
  /** Who is signed in. `fresh`: they proved who they are in the last few minutes. */
  who: (c: Context) => { id: string; name: string; fresh: boolean } | null;
  /** Keep them signed in, confirmed, or with one more passkey. Each returns where to go next. `next` is what the page asked for, so check it. */
  signIn: (c: Context, key: UsedPasskey, next: string) => string | Refused;
  confirm: (c: Context, key: UsedPasskey, next: string) => string;
  /** Make the one change their passkey signed for, with what they typed beside it. Returns where to go next. */
  approve?: (
    c: Context,
    key: UsedPasskey,
    about: string,
    typed: Record<string, string>,
  ) => string | Promise<string>;
  add: (c: Context, key: NewPasskey) => void;
  added: (next: string) => string;
  /** Shown when the passkey isn't known here. */
  unknown: string;
  /** Someone tried too often. Called once every ten minutes for each address. */
  limited?: (ip: string) => void;
}
/** They have a right passkey, and still can't come in. */
interface Refused {
  refused: string;
}
interface UsedPasskey {
  credentialId: string;
  counter: number;
}

/**
 * The requests `passkey.js` makes, for any list of people. Put each at its address, behind the
 * checks the other forms of that area go through.
 */
export function passkeyRequests(options: PasskeyRequestOptions) {
  const { path, cookie, who } = options;
  const passkeys = new Passkeys(options.store, options.now);
  const noted = new Limit({ most: 1, minutes: 10 });
  const no = (c: Context, status: number, why: string) => problem(c, problemFor(status, why));
  const rp = (c: Context) => {
    const { hostname, origin } = new URL(options.originOf(c));
    return { rpID: hostname, origin };
  };

  /** The answer for someone who tried too often. Without addresses to tell people apart, one would lock out everyone. */
  const tooMany = (c: Context) => {
    const ip = from(c);
    if (ip === "local" || !passkeys.limited(ip)) return;
    if (!noted.full(ip, options.now())) {
      noted.add(ip, options.now());
      options.limited?.(ip);
    }
    return no(c, 429, "Too many tries. Please wait ten minutes.");
  };

  const ask = (c: Context, { options: asked, handle }: { options: unknown; handle: string }) => {
    setCookie(c, cookie, handle, {
      httpOnly: true,
      secure: options.originOf(c).startsWith("https:"),
      sameSite: "Strict",
      path,
      maxAge: 300,
    });
    return json(c, { options: asked });
  };
  /** A question can be answered once. */
  const answer = async (c: Context) => {
    const handle = getCookie(c, cookie) ?? "";
    deleteCookie(c, cookie, { path });
    const body = await c.req.parseBody();
    const text = (name: string) => (typeof body[name] === "string" ? body[name] : "");
    let response: unknown;
    try {
      response = onlyValues(JSON.parse(text("credential")));
    } catch {}
    const typed = Object.fromEntries(
      Object.entries(body).flatMap(([k, v]) =>
        k.startsWith("secret_") && typeof v === "string" ? [[k.slice(7), v]] : [],
      ),
    );
    return {
      handle,
      response: response as never,
      name: text("name"),
      next: text("next"),
      about: text("about"),
      typed,
    };
  };

  return {
    async askToSignIn(c: Context) {
      return tooMany(c) ?? ask(c, await passkeys.assertionOptions(rp(c), "signin"));
    },
    async signIn(c: Context) {
      const refused = tooMany(c);
      if (refused) return refused;
      const { handle, response, next } = await answer(c);
      const key = await passkeys.verifyAssertion(rp(c), handle, "signin", response);
      if (!key) {
        passkeys.failed(from(c), "A passkey sign-in didn't match a passkey on this site");
        return no(c, 401, options.unknown);
      }
      const to = options.signIn(c, key, next);
      return typeof to === "string" ? json(c, { next: to }) : no(c, 403, to.refused);
    },

    async askToConfirm(c: Context) {
      const person = who(c);
      if (!person) return no(c, 401, "Please sign in again.");
      return tooMany(c) ?? ask(c, await passkeys.assertionOptions(rp(c), "confirm", person));
    },
    async confirm(c: Context) {
      if (!who(c)) return no(c, 401, "Please sign in again.");
      const refused = tooMany(c);
      if (refused) return refused;
      const { handle, response, next } = await answer(c);
      const key = await passkeys.verifyAssertion(rp(c), handle, "confirm", response);
      if (!key) {
        passkeys.failed(from(c), "Someone signed in couldn't confirm with a passkey");
        return no(c, 401, "That didn't match one of your passkeys.");
      }
      return json(c, { next: options.confirm(c, key, next) });
    },

    // One change, such as one an AI helper asked for: the passkey signs for that change only.
    async askToApprove(c: Context) {
      const person = who(c);
      if (!person) return no(c, 401, "Please sign in again.");
      const about = String((await c.req.parseBody()).about ?? "");
      if (!about) return no(c, 400, "Choose what to approve.");
      return tooMany(c) ?? ask(c, await passkeys.assertionOptions(rp(c), "confirm", person, about));
    },
    async approve(c: Context) {
      if (!who(c) || !options.approve) return no(c, 401, "Please sign in again.");
      const refused = tooMany(c);
      if (refused) return refused;
      const { handle, response, about, typed } = await answer(c);
      const key = await passkeys.verifyAssertion(rp(c), handle, "confirm", response, about);
      if (!key) {
        passkeys.failed(from(c), "Someone signed in couldn't approve a change with a passkey");
        return no(c, 401, "That didn't match one of your passkeys.");
      }
      return json(c, { next: await options.approve(c, key, about, typed) });
    },

    async askToAdd(c: Context) {
      const person = who(c);
      if (!person?.fresh) return no(c, 403, "Confirm it's you first, then try again.");
      return ask(c, await passkeys.registrationOptions(rp(c), person, options.site()));
    },
    async add(c: Context) {
      const person = who(c);
      if (!person?.fresh) return no(c, 403, "Confirm it's you first, then try again.");
      const { handle, response, name, next } = await answer(c);
      const ok = await passkeys.register(rp(c), handle, person, response, name, (key) =>
        options.add(c, key),
      );
      return ok
        ? json(c, { next: options.added(next) })
        : no(c, 400, "That passkey couldn't be added. Please try again.");
    },
  };
}
