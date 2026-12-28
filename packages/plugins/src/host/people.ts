import {
  type Group,
  isContentFlurryError,
  isRecord,
  PeopleService,
  type Principal,
  type UserKind,
} from "@contentflurry/core";
import { erasableFields } from "@contentflurry/schema";
import { asWritten } from "../permissions.ts";
import { askGroups, groupReads } from "./groups.ts";
import {
  type Asking,
  given,
  mistake,
  needing,
  notInWidget,
  notWhileWaiting,
  type Running,
} from "./running.ts";

/** What only a plugin that may make groups can do with them. */
const makesGroups = new Set(["create", "update", "remove"]);

/** People, groups and email, for a plugin. */
export class PeopleAsks {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** People by kind: the site's own with the owner's approval, and the kinds in the definition (D-220). */
  call(by: Asking, args: unknown): unknown {
    const { p, info } = by;
    const { kind, verb, ask } = given(args);
    const what = `people.${kind}.${verb}`;
    notInWidget(by, what, "they change");
    if (!PeopleService.reads.has(String(verb))) notWhileWaiting(by, what);
    try {
      const asked = isRecord(ask) ? ask : {};
      const why = info.emails?.what;
      const service = new PeopleService(this.host.broker, p, why ? { why } : {});
      const done = service.call(String(kind), String(verb), asked) ?? null;
      if (verb === "email") this.sentTo(p, String(kind), asked.message, Number(done));
      return done;
    } catch (err) {
      if (isContentFlurryError(err)) throw mistake(`${what}: ${err.message}`);
      throw err;
    }
  }

  /** Groups of the plugin's own: those in its definition, and any it made (D-212). */
  groups(by: Asking, args: unknown): unknown {
    const { p, info } = by;
    const { verb, ask } = given(args);
    const does = String(verb);
    notInWidget(by, "groups", "someone joins");
    if (!groupReads.has(does)) notWhileWaiting(by, `groups.${does}`);
    if (makesGroups.has(does) && !info.permissions.includes("groups:create"))
      throw mistake(
        `${needing(`groups.${does}`, "create", "groups")} Groups you always have go in \`groups\` in the definition.`,
      );
    try {
      return askGroups(this.host.broker, p, does, isRecord(ask) ? ask : {}) ?? null;
    } catch (err) {
      if (isContentFlurryError(err)) throw mistake(`groups: ${err.message}`);
      throw err;
    }
  }

  /** Put whoever sent the form in groups, or take them out. False when nobody is signed in. */
  join(by: Asking, args: unknown): boolean {
    const { verb, names, until } = given(args);
    if (!Array.isArray(names))
      throw mistake(
        'user.joinGroups and user.leaveGroups take a list of names, such as ["supporters"].',
      );
    if (!by.member && !by.still) return false;
    const people = [{ email: by.member?.email, until }];
    // All of them, or none when one isn't there.
    this.host.broker.together(() => {
      for (const name of names) this.groups(by, { verb, ask: { name, people } });
    });
    return true;
  }

  /** Who's signed in, for a plugin that keeps things about people. */
  me({ info, still, member }: Asking): object | null {
    const { types, people, permissions } = info;
    const keeps =
      Object.values(types).some((t) => erasableFields(t)) ||
      Object.keys(people).length ||
      permissions.includes("people:read:members");
    if (!keeps)
      throw mistake(
        `user.me: only a plugin that keeps things about people knows who's signed in. It needs a type with fields that \`eraseOnRequest\`, a kind in \`people\`, or ${asWritten("see", "members")} in its \`permissions\`.`,
      );
    return still || !member ? null : { kind: "member", ...member };
  }

  /** Email someone who gave the plugin their address, such as a receipt (D-209). */
  email(by: Asking, args: unknown): boolean {
    const { p, info } = by;
    if (!info.emails) throw mistake("email: say why in the plugin's `emails` first.");
    notWhileWaiting(by, "email");
    const { to, subject, text } = given(args);
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const message = {
      at: this.host.clock().toISOString(),
      plugin: p.name,
      to: str(to),
      subject: str(subject).slice(0, 200),
      text: str(text).slice(0, 10_000),
    };
    const queued = this.host.broker.pluginMail.create(
      p,
      message.to,
      message.subject,
      message.text,
      info.emails.what,
    );
    this.host.outbox.unshift(message);
    this.host.outbox.length = Math.min(this.host.outbox.length, 100);
    if (queued) this.host.onMail();
    // Never the address or the subject.
    this.host.log?.info(queued ? "A plugin emailed someone" : "A plugin's email wasn't sent", {
      plugin: p.name,
    });
    return queued;
  }

  /** Note an email to people of a kind, for a plugin's tests and the log, and send what's waiting. */
  private sentTo(p: Principal, kind: string, message: unknown, people: number): void {
    const { subject = "", text = "" } = Object(message) as { subject?: string; text?: string };
    const to = kind === "staff" ? {} : { to: kind };
    this.host.outbox.unshift({
      at: this.host.clock().toISOString(),
      plugin: p.name,
      ...to,
      subject,
      text,
    });
    this.host.outbox.length = Math.min(this.host.outbox.length, 100);
    if (people) this.host.onMail();
    // Not the subject: a plugin may put someone's details in it.
    this.host.log?.info("A plugin emailed people", { plugin: p.name, kind, people });
  }

  /** Every kind of people in the plugins' definitions. */
  kinds(): UserKind[] {
    return [...this.host.installed.values()].flatMap(({ info }) =>
      Object.entries(info.people).map(([name, kind]) => ({
        ...kind,
        name: `${info.name}:${name}`,
        about: Object.keys(info.types).filter((type) =>
          erasableFields(info.types[type] ?? { fields: {} }),
        ),
      })),
    );
  }

  /** Every group in the plugins' definitions. */
  allGroups(): Group[] {
    return [...this.host.installed.values()].flatMap(({ info }) =>
      Object.entries(info.groups).map(([name, { label, what, join }]) => ({
        name: `${info.name}:${name}`,
        label,
        what,
        join: join ?? null,
      })),
    );
  }
}
