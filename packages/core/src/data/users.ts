import { randomUUID } from "node:crypto";
import { cleanAddress, isMailAddress } from "@contentflurry/mail";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/**
 * Users: everyone who uses the public site and whose address it knows. Members and subscribers have
 * modules of their own, for how they join. Here are the kinds a plugin adds, such as a shop's customers,
 * and one way to look through all of them (D-220).
 */

/** A kind of people that a plugin keeps, as its definition says. */
export interface UserKind {
  /** With the plugin in front: `shop:customers`. */
  name: string;
  /** What several are called, and one: "Customers" and "Customer". */
  label: string;
  one: string;
  /** How long someone is kept after the plugin last had to do with them. */
  days: number;
  /** The plugin's types with items about one person, such as orders. They go along when someone is erased. */
  about: readonly string[];
}

export interface User {
  id: string;
  kind: string;
  email: string;
  addedAt: string;
  /** Only members can be. */
  banned?: boolean;
}

/** Which of them. All of it must be true. */
export interface UserQuery {
  id?: string;
  email?: string;
  /** Part of the address, for the admin's lists. Plugins can't ask for it. */
  search?: string;
  /** By its full name, such as `shop:vip`. */
  group?: string;
  banned?: boolean;
}

/** What users need from the broker, besides what it lends everyone. */
interface UsersHost extends BrokerHost {
  /** Take what's about someone out of items of these types. */
  forgetAbout(email: string, types: readonly string[]): void;
  /** Queue one email to each of them. Returns how many. */
  emailEach(
    p: Principal,
    people: readonly { email: string; person: string }[],
    message: { subject: string; text: string; why: string },
  ): number;
}

/** What a plugin can be allowed to do with people it doesn't keep itself: `read:members`. */
export type PeopleVerb = "read" | "create" | "email" | "ban" | "remove";

/** The kinds every site has. A plugin can't call its own one of these. */
export const siteKinds = ["members", "staff", "subscribers"] as const;

const day = 86_400_000;

export class Users {
  /** The kinds plugins name in their definitions, which come and go with the plugin. */
  kinds: () => UserKind[] = () => [];
  private readonly host: UsersHost;

  constructor(host: UsersHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  kind(name: string): UserKind | null {
    return this.kinds().find((k) => k.name === name) ?? null;
  }

  /** Email members or people of a plugin's kind. `why` is in the plugin's words that the owner approved. */
  email(
    p: Principal,
    kind: string,
    users: readonly User[],
    message: { subject: string; text: string; why: string },
  ): number {
    this.may(p, "email", kind);
    const people = users.map(({ id, email }) => ({ email, person: `${kind}/${id}` }));
    return this.host.emailEach(p, people, message);
  }

  /** Keep someone, or keep them for longer when they're there already. */
  create(p: Principal, name: string, address: string): User {
    this.may(p, "create", name);
    const kind = this.known(name);
    const email = cleanAddress(address);
    if (!isMailAddress(email))
      throw refused("that doesn't look like an email address. It should be like name@example.com");
    const now = this.host.now();
    const until = new Date(Date.parse(now) + kind.days * day).toISOString();
    const there = this.db.users.find({ kind: name, email });
    if (there.any()) this.host.tx(() => there.set({ until }));
    else
      this.host.change(() => {
        this.db.users.add({ kind: name, email, id: randomUUID(), addedAt: now, until });
        this.host.audit(p, "user.add", name, `Added a ${kind.one.toLowerCase()}`);
      });
    const [user] = this.look(name, { email }, 1, 0);
    return user as User;
  }

  /** The newest first. */
  find(
    p: Principal,
    kind: string,
    { query = {}, limit = 50, skip = 0 }: { query?: UserQuery; limit?: number; skip?: number } = {},
  ): User[] {
    this.may(p, "read", kind);
    return this.look(kind, query, limit, skip);
  }

  count(p: Principal, kind: string, query: UserQuery = {}): number {
    this.may(p, "read", kind);
    const { sql, params } = this.matching(kind, query);
    return this.db.ask<{ n: number }>(`SELECT count(*) AS n FROM (${sql})`, ...params)[0]?.n ?? 0;
  }

  /** Who it is that `person` names, such as `members/1f3c…`, as the link in an email does. */
  named(person: string): User | null {
    const [kind = "", id = ""] = person.split("/");
    return this.look(kind, { id }, 1, 0)[0] ?? null;
  }

  /** Someone wants no more emails to everyone from this plugin, or changed their mind. */
  hearFrom(plugin: string, person: string, on: boolean): void {
    const user = this.named(person);
    if (!user) return;
    const stop = { plugin, email: user.email };
    this.host.tx(() => {
      if (on) this.db.mailStops.find(stop).remove();
      else {
        this.db.mailStops.put({ ...stop, at: this.host.now() });
        const waiting = { person: { $exists: true }, nextAt: { $exists: true } };
        this.db.pluginMail.find({ ...stop, ...waiting }).remove();
      }
    });
  }

  hearsFrom(plugin: string, email: string): boolean {
    return !this.db.mailStops.find({ plugin, email }).any();
  }

  /** Whoever something is about to be done to, for who may do that. They aren't shown to anyone. */
  toChange(p: Principal, verb: PeopleVerb, kind: string, query: UserQuery): User[] {
    this.may(p, verb, kind);
    return this.look(kind, query, -1, 0);
  }

  /** Erase people of a plugin's kind, with what's about them in what that plugin keeps. */
  remove(p: Principal, name: string, users: readonly User[]): void {
    this.may(p, "remove", name);
    if (!users.length) return;
    const { one, about } = this.known(name);
    this.host.change(() => {
      for (const { email } of users) {
        this.host.forgetAbout(email, about);
        this.db.users.find({ kind: name, email }).remove();
      }
      this.host.audit(
        p,
        "user.remove",
        name,
        users.length === 1
          ? `Erased a ${one.toLowerCase()}`
          : `Erased ${users.length} people of the kind “${one}”`,
      );
    });
  }

  /** The kinds whoever has this address is one of, for their data. */
  of(address: string): { kind: string; addedAt: string; until: string }[] {
    return this.db.users
      .find({ email: cleanAddress(address) })
      .oldest("addedAt")
      .only("kind", "addedAt", "until")
      .all();
  }

  /** Someone has another address from now on. */
  moved(from: string, to: string): void {
    for (const { kind, ...row } of this.db.users.find({ email: from }).all())
      if (!this.db.users.find({ kind, email: to }).any())
        this.db.users.find({ kind, email: from }).set({ email: to, id: row.id });
    for (const { plugin, at } of this.db.mailStops.find({ email: from }).all())
      this.db.mailStops.put({ plugin, email: to, at });
    this.forget(from);
  }

  forget(email: string): void {
    this.db.users.find({ email }).remove();
    this.db.mailStops.find({ email }).remove();
  }

  /** Forget who the plugin had nothing to do with for as long as it said. */
  prune(): number {
    return this.db.users.find({ until: { $lt: this.host.now() } }).remove();
  }

  /** A plugin has its own kinds, and for the site's it needs the owner's approval. People need to manage members. */
  may(p: Principal, verb: PeopleVerb, kind: string): void {
    const site = (siteKinds as readonly string[]).includes(kind);
    if (p.kind !== "plugin")
      this.host.allow(p, {
        can: verb === "read" ? "see" : "write",
        table: tables.get(kind) ?? "members",
        to: `${verb === "read" ? "see" : "change"} ${this.kind(kind)?.label.toLowerCase() ?? kind}`,
        person: true,
        confirm: verb === "remove",
      });
    else if (site ? !p.people?.includes(`${verb}:${kind}`) : !this.ownKind(p, kind))
      throw refused(
        site
          ? `the plugin isn't allowed that. If its code can't show that it needs it, add { can: ["${{ read: "see", remove: "delete" }[verb as string] ?? verb}"], tables: ["${kind}"] } to its \`permissions\``
          : `the plugin has no kind of people called ${kind.split(":").at(-1)}`,
      );
  }

  private ownKind(p: Principal, kind: string): boolean {
    return kind.startsWith(`${p.id.slice("plugin:".length)}:`) && this.kind(kind) !== null;
  }

  private known(name: string): UserKind {
    const kind = this.kind(name);
    if (!kind) throw new ContentFlurryError("CF-DOC001", { what: "kind of people", id: name });
    return kind;
  }

  private look(kind: string, query: UserQuery, limit: number, skip: number): User[] {
    const { sql, params } = this.matching(kind, query);
    const rows = this.db.ask<User & { banned: number }>(
      `${sql} ORDER BY addedAt DESC, id LIMIT ? OFFSET ?`,
      ...params,
      limit,
      skip,
    );
    return rows.map(({ id, email, addedAt, banned }) => ({
      id,
      kind,
      email,
      addedAt,
      ...(kind === "members" ? { banned: banned === 1 } : {}),
    }));
  }

  private matching(kind: string, query: UserQuery): { sql: string; params: string[] } {
    const params: string[] = [];
    const where: string[] = [];
    const and = (sql: string, ...values: string[]) => {
      where.push(sql);
      params.push(...values);
    };
    const from =
      sources.get(kind) ?? "SELECT id, email, added_at AS addedAt, 0 AS banned, kind FROM users";
    if (!sources.has(kind)) and("kind = ?", kind);
    if (query.id !== undefined) and("id = ?", query.id);
    if (query.email !== undefined) and("email = ?", cleanAddress(query.email));
    if (query.search !== undefined) and("instr(email, ?) > 0", cleanAddress(query.search));
    if (query.banned !== undefined) and(`banned = ${query.banned ? 1 : 0}`);
    if (query.group !== undefined)
      and(
        "email IN (SELECT email FROM group_members WHERE in_group = ? AND (until IS NULL OR until > ?))",
        query.group,
        this.host.now(),
      );
    return {
      sql: `SELECT * FROM (${from})${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`,
      params,
    };
  }
}

/** Where a person's right to see and change each kind is, when it isn't with members. */
const tables = new Map([
  ["staff", "people"],
  ["subscribers", "settings"],
]);

const sources = new Map([
  [
    "members",
    "SELECT id, email, added_at AS addedAt, banned_at IS NOT NULL AS banned FROM members",
  ],
  [
    "subscribers",
    "SELECT id, email, confirmed_at AS addedAt, 0 AS banned FROM subscribers WHERE confirmed_at IS NOT NULL",
  ],
]);

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
