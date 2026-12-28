import { cleanAddress, isMailAddress } from "@contentflurry/mail";
import { type Records, recordsOf } from "@contentflurry/query";
import type { CheckName } from "../access/checks.ts";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./host.ts";
import { memberPrefix } from "./members/types.ts";
import type { RowOf } from "./tables.ts";

/**
 * Groups of users, such as Supporters, which open pages kept for them (D-212). People are in them by
 * address, so someone who hasn't joined yet is in theirs once they do. Staff are in teams instead.
 */

/** One made in the admin has a name of its own, and a plugin's starts with the plugin: `donations:supporters`. */
export const isGroupName = (name: string): boolean =>
  /^(?:[a-z][a-z0-9-]{0,39}:)?[a-z][a-z0-9_-]{0,39}$/.test(name);

/** What it's called in words, what it's for, and where someone can join, or null. */
export interface GroupWords {
  label: string;
  what: string;
  join: string | null;
}
export interface Group extends GroupWords {
  name: string;
}

/** A group someone is in. */
export interface InGroup {
  group: string;
  /** When it ends, or null for as long as nobody takes them out. */
  until: string | null;
  /** A plugin's name, or the id of who put them in it in the admin. */
  by: string;
  at: string;
}

/** The most people one call can put in a group or take out. */
const maxAtOnce = 1000;

export class Groups {
  /** Those that plugins name in their definition, which come and go with the plugin. */
  declared: () => Group[] = () => [];
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  find(): Group[] {
    const made = this.db.groups.only("name", "label", "what", "joinPath").all();
    return [
      ...this.declared(),
      ...made.map(({ joinPath, ...g }) => ({ ...g, join: joinPath ?? null })),
    ].sort((a, b) => a.label.localeCompare(b.label));
  }

  get(name: string): Group | null {
    return this.find().find((g) => g.name === name) ?? null;
  }

  create(p: Principal, name: string, words: Partial<GroupWords>): Group {
    this.mayChange(p, name, "make groups");
    if (!isGroupName(name) || (p.kind !== "plugin" && name.includes(":")))
      throw refused("name a group with lowercase letters, digits, - and _, such as supporters");
    if (this.get(name)) throw refused(`there's already a group called ${name}`);
    const said = cleaned({ label: "", what: "", join: null, ...words });
    this.host.change(() => {
      const at = this.host.now();
      this.kept(p).create({ name, ...stored(said), createdAt: at, updatedAt: at });
      this.host.audit(p, "group.create", name, `Made the group ${said.label}`);
    });
    return { name, ...said };
  }

  update(p: Principal, name: string, words: Partial<GroupWords>): Group {
    this.mayChange(p, name, "change groups");
    const said = cleaned({ ...this.made(name), ...words });
    this.host.change(() => {
      this.kept(p).update({ name }, { ...stored(said), updatedAt: this.host.now() });
      this.host.audit(p, "group.update", name, `Changed the group ${said.label}`);
    });
    return { name, ...said };
  }

  /** A group that pages are kept for can't go: nobody could open them, and nothing would say why. */
  remove(p: Principal, name: string): void {
    this.mayChange(p, name, "delete groups");
    const { label } = this.made(name);
    const pages = this.pagesFor(name);
    if (pages)
      throw refused(
        `${pages === 1 ? "a page is" : `${pages} pages are`} kept for ${label}. Choose someone else who can open ${pages === 1 ? "it" : "them"} first`,
      );
    this.host.change(() => {
      this.db.groupMembers.find({ inGroup: name }).remove();
      this.kept(p).remove({ name });
      this.host.audit(p, "group.delete", name, `Deleted the group ${label}`);
    });
  }

  /** Whether someone made it, so it can change. The others come with a plugin. */
  isMade(name: string): boolean {
    return this.db.groups.find({ name }).any();
  }

  /** How many items are kept for a group. */
  pagesFor(name: string): number {
    return this.db.documents.find({ forGroup: name }).count();
  }

  /**
   * Put people in a group until a time, or without `until` for as long as nobody takes them out. Doing
   * it again changes when it ends.
   */
  addMembers(
    p: Principal,
    name: string,
    people: readonly { email: string; until?: string | null | undefined }[],
  ): void {
    this.mayChange(p, name, "put members in a group");
    const { label } = this.known(name);
    const rows = fewEnough(people).map(({ email, until }) => {
      const address = cleanAddress(email);
      if (!isMailAddress(address))
        throw refused(
          "that doesn't look like an email address. It should be like name@example.com",
        );
      if (until && Number.isNaN(Date.parse(until))) throw refused("say when it ends as a date");
      return { email: address, until: until ? new Date(until).toISOString() : null };
    });
    this.host.change(() => {
      for (const row of rows) {
        this.db.groupMembers.put({ ...row, inGroup: name, by: p.id, at: this.host.now() });
        const member = this.memberAt(row.email);
        this.host.audit(
          p,
          "member.join",
          member ? memberPrefix + member : "members",
          `Put ${member ? "a member" : "someone who hasn't joined yet"} in the group ${label}`,
        );
      }
    });
  }

  removeMembers(p: Principal, name: string, people: readonly { email: string }[]): void {
    this.mayChange(p, name, "take members out of a group");
    const emails = fewEnough(people).map(({ email }) => cleanAddress(email));
    const label = this.get(name)?.label ?? name;
    this.host.change(() => {
      for (const email of emails) {
        if (!this.db.groupMembers.find({ email, inGroup: name }).remove()) continue;
        const member = this.memberAt(email);
        this.host.audit(
          p,
          "member.leave",
          member ? memberPrefix + member : "members",
          `Took ${member ? "a member" : "someone who hasn't joined yet"} out of the group ${label}`,
        );
      }
    });
  }

  hasMember(p: Principal, name: string, address: string): boolean {
    this.mayChange(p, name, "see who's in a group");
    return this.of(address).some((g) => g.group === name);
  }

  /** Who's in a group now, the newest first. */
  findMembers(
    p: Principal,
    name: string,
    { limit = 50, skip = 0 }: { limit?: number; skip?: number } = {},
  ): { email: string; until: string | null; by: string; id: string | null }[] {
    this.mayChange(p, name, "see who's in a group");
    return this.db.ask(
      `SELECT g.email, g.until, g.by, m.id FROM group_members g LEFT JOIN members m ON m.email = g.email
       WHERE g.in_group = ? AND (g.until IS NULL OR g.until > ?) ORDER BY g.at DESC, g.email LIMIT ? OFFSET ?`,
      name,
      this.host.now(),
      limit,
      skip,
    );
  }

  /** How many are in each group now. */
  sizes(p: Principal): Map<string, number> {
    this.mayManage(p, "see groups");
    const rows = this.db.ask<{ name: string; n: number }>(
      `SELECT in_group AS name, count(*) AS n FROM group_members WHERE until IS NULL OR until > ? GROUP BY 1`,
      this.host.now(),
    );
    return new Map(rows.map(({ name, n }) => [name, n]));
  }

  /** The groups whoever has this address is in now, the oldest first. */
  of(address: string): InGroup[] {
    const now = this.host.now();
    return this.db.groupMembers
      .find({ email: cleanAddress(address) })
      .oldest("at")
      .all()
      .filter((g) => !g.until || g.until > now)
      .map(({ inGroup, until, by, at }) => ({ group: inGroup, until: until ?? null, by, at }));
  }

  /** Someone has another address from now on. A group that address is in already stays as it is. */
  moved(from: string, to: string): void {
    const there = new Set(this.of(to).map((g) => g.group));
    for (const { group, until, by, at } of this.of(from))
      if (!there.has(group)) this.db.groupMembers.put({ email: to, inGroup: group, until, by, at });
    this.forget(from);
  }

  forget(email: string): void {
    this.db.groupMembers.find({ email }).remove();
  }

  /** Forget who was in a group until over a day ago. */
  prune(): number {
    const before = new Date(Date.parse(this.host.now()) - 86_400_000).toISOString();
    return this.db.groupMembers.find({ until: { $lt: before } }).remove();
  }

  private memberAt(email: string): string | undefined {
    return this.db.members.find({ email }).first()?.id;
  }

  private known(name: string): Group {
    const group = this.get(name);
    if (!group) throw new ContentFlurryError("CF-DOC001", { what: "group", id: name });
    return group;
  }

  /** One that was made, and not one a plugin's definition names. */
  private made(name: string): GroupWords {
    const group = this.known(name);
    if (!this.isMade(name))
      throw refused(`${group.label} comes with a plugin, whose definition says what it is`);
    return { label: group.label, what: group.what, join: group.join };
  }

  /** The groups that are kept, asked as this person. A plugin has no role: `mayChange` keeps it to its own. */
  private kept(p: Principal): Records<RowOf<"groups">> {
    return p.kind === "plugin" ? recordsOf(this.db.groups) : this.host.asPerson(p).content.groups;
  }

  /** People need a role that opens it. A plugin can only touch groups of its own. */
  private mayChange(p: Principal, name: string, to: CheckName): void {
    if (p.kind !== "plugin") this.mayManage(p, to);
    else if (!name.startsWith(`${p.id.slice("plugin:".length)}:`))
      throw refused("a plugin can only use groups of its own");
  }

  private mayManage(p: Principal, to: CheckName): void {
    this.host.allow(p, to);
  }
}

function cleaned({ label, what, join }: GroupWords): GroupWords {
  const said = { label: label.trim(), what: what.trim(), join: join?.trim() || null };
  if (!said.label || said.label.length > 40)
    throw refused("a group needs a label of at most 40 characters, such as Supporters");
  if (said.what.length > 120) throw refused("say what the group is for in at most 120 characters");
  if (said.join && !/^\/(?!\/)[^\s\\]{0,199}$/.test(said.join))
    throw refused("where to join is a path on this site, such as /give");
  return said;
}

const stored = ({ join, ...said }: GroupWords) => ({ ...said, joinPath: join });

function fewEnough<T>(people: readonly T[]): readonly T[] {
  if (people.length > maxAtOnce)
    throw refused(`put in or take out at most ${maxAtOnce} people at a time`);
  return people;
}

const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
