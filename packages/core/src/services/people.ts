import type { Principal } from "../access/principal.ts";
import type { Broker } from "../data/broker.ts";
import { pluginMailAtOnce } from "../data/mail.ts";
import { type PeopleVerb, siteKinds, type User, type UserQuery } from "../data/users.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { existing } from "../errors/existing.ts";
import { type Ask, whole } from "./ask.ts";

export interface PeopleServiceOptions {
  /** What the plugin's `emails` says, which each email to people ends with. */
  why?: string;
}

/**
 * Answers what `peopleFor` in the schema asks, for whoever asks it (D-220). A plugin calls its kinds
 * and groups by their own names, and here they get the plugin's in front.
 */
export class PeopleService {
  private readonly broker: Broker;
  private readonly p: Principal;
  private readonly options: PeopleServiceOptions;

  constructor(broker: Broker, p: Principal, options: PeopleServiceOptions = {}) {
    this.broker = broker;
    this.p = p;
    this.options = options;
  }

  /** Verbs that change nothing, so a check can wait for them. */
  static readonly reads: ReadonlySet<string> = new Set(["find", "count", "getGroups"]);

  /** One call, as it comes out of a sandbox. */
  call(kindName: string, verb: string, ask: Ask): unknown {
    const { p } = this;
    const { users, groups, members, subscribers } = this.broker;
    const mine = p.kind === "plugin" ? `${p.id.slice("plugin:".length)}:` : "";
    const ofSite = (siteKinds as readonly string[]).includes(kindName);
    const kind = ofSite ? kindName : mine + kindName;
    if (kind === "staff") return this.staff(verb, ask);
    const shown = (user: User) => ({ ...user, kind: kindName });

    const which = (ask.which ?? {}) as Ask;
    const query = queryFrom(which.query, mine, kind);
    /** Who to act on: every match, or as many as were asked for. */
    const chosen = (does: PeopleVerb): User[] => {
      const all = users.toChange(p, does, kind, query);
      const skip = whole(which.skip, 0, 0);
      return which.limit === undefined
        ? all.slice(skip)
        : all.slice(skip, skip + whole(which.limit, 50, 1));
    };
    const names = () => listOf(ask.groups).map((name) => mine + name);

    /** The one member to help sign in. A plugin never can, whatever it was allowed. */
    const one = (): string => {
      const { id } = query;
      if (p.kind === "plugin" || kind !== "members" || !id)
        throw refused(`people.${kindName} can't ${verb}`);
      return id;
    };

    const sayWho = () => {
      if (!Object.keys(query).length)
        throw refused(
          `to ${verb} people, say who with a \`query\`, so it's never everyone by mistake`,
        );
    };

    switch (verb) {
      case "find":
        return users
          .find(p, kind, {
            query,
            limit: Math.min(whole(which.limit, 50, 1), 500),
            skip: whole(which.skip, 0, 0),
          })
          .map(shown);
      case "count":
        return users.count(p, kind, query);
      case "create": {
        const email = String(ask.email ?? "");
        if (kind === "members") {
          if (p.kind === "plugin")
            throw refused("members join by signing in, or the owner adds them");
          return shown(
            users.find(p, kind, { query: { id: members.create(p, email).id } })[0] as User,
          );
        }
        if (kind !== "subscribers") return shown(users.create(p, kind, email));
        users.may(p, "create", kind);
        subscribers.ask(email);
        return null;
      }
      case "joinGroups":
      case "leaveGroups": {
        // Who's in a group can be read, so it takes seeing them first.
        const found = chosen("read").map(({ email }) => ({ email }));
        const until = typeof ask.until === "string" ? ask.until : null;
        this.broker.together(() => {
          for (const name of names())
            for (let at = 0; at < found.length; at += 1000) {
              const some = found.slice(at, at + 1000);
              if (verb === "leaveGroups") groups.removeMembers(p, name, some);
              else
                groups.addMembers(
                  p,
                  name,
                  some.map((one) => ({ ...one, until })),
                );
            }
        });
        return found.length;
      }
      case "getGroups": {
        const isIn = chosen("read").flatMap(({ email }) => groups.of(email).map((g) => g.group));
        return [...new Set(isIn)]
          .filter((name) => name.startsWith(mine))
          .map((name) => name.slice(mine.length));
      }
      case "email": {
        if (kind === "subscribers") return this.news(ask);
        const message = messageFrom(ask.message);
        const found = chosen("email").filter((one) => !one.banned);
        if (found.length > pluginMailAtOnce)
          throw refused(
            `one email can go to ${pluginMailAtOnce} people, and that's ${found.length}. Send it in parts with \`limit\` and \`skip\``,
          );
        const { why } = this.options;
        if (!why)
          throw refused("say why in the plugin's `emails` first, since each email ends with it");
        return this.broker.users.email(p, kind, found, { ...message, why });
      }
      case "unsubscribe": {
        sayWho();
        users.may(p, "remove", "subscribers");
        const found = kind === "subscribers" ? chosen("remove") : chosen("read");
        const listed = found.flatMap(({ email }) =>
          users.toChange(p, "remove", "subscribers", { email }),
        );
        this.broker.together(() => {
          for (const { id } of listed) subscribers.remove(p, id);
        });
        return listed.length;
      }
      case "ban":
      case "unban": {
        // Someone of another kind signs in as a member, if they do.
        sayWho();
        users.may(p, "ban", "members");
        const found =
          kind === "members"
            ? chosen("ban")
            : chosen("read").flatMap(({ email }) => users.toChange(p, "ban", "members", { email }));
        const change = found.filter((m) => m.banned === (verb === "unban"));
        this.broker.together(() => {
          for (const { id } of change) members.ban(p, id, verb === "ban");
        });
        return change.length;
      }
      case "remove": {
        sayWho();
        const found = chosen("remove");
        this.broker.together(() => {
          if (kind === "members") for (const { id } of found) members.remove(p, id);
          else if (kind === "subscribers") for (const { id } of found) subscribers.remove(p, id);
          else users.remove(p, kind, found);
        });
        return found.length;
      }
      case "passkeys":
        return existing(members.get(p, one()), "member", one()).keys;
      case "removePasskeys":
        return members.removePasskeys(
          p,
          one(),
          typeof ask.key === "string" && ask.key ? ask.key : undefined,
        );
      case "enableEmailCodes":
        return members.acceptHelp(p, one());
      case "sendEmailCode":
        return members.sendSignIn(p, one());
      case "signOut":
        return members.signOutMember(p, one());
      default:
        throw refused(`people can't ${verb}`);
    }
  }

  /** Subscribers asked for new posts and no more, so they get the site's own email about one. */
  private news(ask: Ask): number {
    const { query, limit, skip } = (ask.which ?? {}) as Ask;
    if (Object.keys(query ?? {}).length || limit !== undefined || skip !== undefined)
      throw refused("an email to subscribers is for all of them, so leave out the query");
    const { doc, ...other } = (ask.message ?? {}) as Ask;
    if (typeof doc !== "string" || Object.keys(other).length)
      throw refused(
        "subscribers signed up for new posts, so say only which one, such as `email({ doc: doc.id })`",
      );
    this.broker.subscribers.choose(this.p, doc, true);
    return this.broker.subscribers.count();
  }

  /** Who works here: their name and roles, and never an address. Only the admin changes anything about them. */
  private staff(verb: string, ask: Ask): unknown {
    if (verb !== "find" && verb !== "count" && verb !== "email")
      throw refused(`staff can only be changed in the admin, so people.staff can't ${verb}`);
    const which = (ask.which ?? {}) as Ask;
    const { id, role, ...other } = (which.query ?? {}) as Ask;
    if (Object.keys(other).length)
      throw refused(`staff can be found by id or role, and not by ${Object.keys(other)[0]}`);
    if (verb === "email") {
      if (which.limit !== undefined || which.skip !== undefined)
        throw refused("an email to staff is for all who match, so leave out `limit` and `skip`");
      return this.broker.staff.email(this.p, { id, role }, messageFrom(ask.message));
    }
    const found = this.broker.staff
      .names(this.p)
      .filter(
        (s) =>
          (id === undefined || s.id === id) &&
          (role === undefined || s.roles.includes(String(role))),
      );
    if (verb === "count") return found.length;
    const skip = whole(which.skip, 0, 0);
    return found
      .slice(skip, skip + Math.min(whole(which.limit, 50, 1), 500))
      .map((s) => ({ ...s, kind: "staff" }));
  }
}

function queryFrom(from: unknown, mine: string, kind: string): UserQuery {
  const { id, email, group, banned, ...other } = (from ?? {}) as Ask;
  const unknown = Object.keys(other)[0];
  if (unknown) throw refused(`people can be found by id, email or group, and not by ${unknown}`);
  if (banned !== undefined && kind !== "members") throw refused("only members can be banned");
  // A query on something that's missing would otherwise be about everyone.
  const text = (v: unknown, name: string) => {
    if (typeof v !== "string" || !v) throw refused(`the \`${name}\` in the query is empty`);
    return v;
  };
  const given = (from ?? {}) as object;
  return {
    ...("id" in given ? { id: text(id, "id") } : {}),
    ...("email" in given ? { email: text(email, "email") } : {}),
    ...("group" in given ? { group: mine + text(group, "group") } : {}),
    ...("banned" in given ? { banned: banned === true } : {}),
  };
}

function messageFrom(from: unknown): { subject: string; text: string } {
  const { subject, text } = (from ?? {}) as Ask;
  if (typeof subject !== "string" || !subject.trim()) throw refused("the email needs a `subject`");
  if (typeof text !== "string" || !text.trim()) throw refused("the email needs a `text`");
  return { subject, text };
}

function listOf(from: unknown): string[] {
  if (!Array.isArray(from) || !from.length) throw refused('name the groups, such as ["vip"]');
  return from.map(String);
}

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
