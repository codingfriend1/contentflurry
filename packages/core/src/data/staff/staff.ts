import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type {
  Data,
  EraseChoice,
  Person,
  PersonExport,
  PersonWork,
  ReviewedPerson,
} from "../broker/types.ts";
import { commentNameLength, plainName } from "../comments.ts";
import { dropViews, endKeys, keysMadeBy, purgeDocuments, scrubPerson } from "../erase.ts";
import { checkGiven, checkRole, endDate, guardOwner, stopped, worker } from "./checks.ts";
import type { StaffHost } from "./host.ts";

/** What staff need from the broker besides: email, and what they made. */
export interface StaffMemberHost extends StaffHost {
  keepActivityDays: number;
  /** Refuse a plugin the owner hasn't let read or email staff. */
  mayPlugin(p: Principal, verb: "read" | "email"): void;
  /** Email the owner from a plugin, with the site's other notices. Whether it's on its way. */
  emailOwner(p: Principal, message: { subject: string; text: string }): boolean;
  /** Email people from a plugin. Returns how many it's on its way to. */
  emailEach(
    p: Principal,
    people: { email: string; person: string | null }[],
    message: { subject: string; text: string; why: string },
  ): number;
  /** One version of an item, with only the fields `p` may read. */
  readable(
    p: Principal,
    item: { id: string; type: string; createdBy: string },
    version: string,
  ): Data;
  /** What an item is called in one version. */
  titleIn(version: string, type: string): string;
  whereUsed(id: string): string[];
  unusedImagesOf(person: string): string[];
  removeImageFiles(ids: readonly string[]): void;
  /** Find it again, and draw the pages that show it again. */
  itemChanged(type: string, id: string): void;
  /** Change lines of the activity log that are there already, and seal it again. */
  rewriteLog(change: () => void): void;
}

/** The people who run the site: who they are, what they may do, and taking them off it. */
export class Staff {
  private readonly host: StaffMemberHost;

  constructor(host: StaffMemberHost) {
    this.host = host;
  }

  /** Everyone who can sign in to the admin, with their sessions. Needs to manage people. */
  find(p: Principal): Person[] {
    this.host.allow(p, { can: "see", table: "people", to: "see who can sign in" });
    const rows = this.host.db.principals
      .find({ kind: "user", removedAt: { $exists: false } })
      .oldest("createdAt")
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      allRoles: this.host.roleAssignments.all(r.id),
      roles: this.host.roleAssignments.by(r.id),
      teams: this.host.roleAssignments.teams(r.id),
      createdAt: r.createdAt,
      endsAt: r.endsAt,
      stopped: stopped(r, this.host.now()),
      sessions: this.host.signIns.devices(r.id),
    }));
  }

  get(p: Principal, id: string): Person | null {
    return this.find(p).find((one) => one.id === id) ?? null;
  }

  /** Checked before a form about new people is filled in, so a passkey is asked for first. */
  mayAdd(p: Principal): void {
    this.host.allow(p, { can: "write", table: "people", to: "add people", confirm: true });
  }

  /**
   * An account for someone who wrote for the site before it came here. Nobody can sign in to it until
   * a manager makes them a link. `publicName` is what visitors already knew them by.
   */
  create(p: Principal, input: { name: string; publicName?: string; role?: string }): Person {
    this.mayAdd(p);
    const name = plainName(input.name).slice(0, 100) || "New person";
    if (input.role) checkRole(this.host, p, input.role, name);
    const id = `user:${uuidv7()}`;
    this.host.change(() => {
      this.host.db.principals.add({
        id,
        kind: "user",
        name,
        publicName: plainName(input.publicName ?? "").slice(0, commentNameLength) || null,
        createdAt: this.host.now(),
      });
      this.host.roleAssignments.set(id, input.role ? [input.role] : []);
      this.host.audit(p, "person.add", id, `Added ${name}`, "Added a person");
    });
    return this.get(p, id) as Person;
  }

  /**
   * Give someone exactly these roles, put them in exactly these teams, or say when their access ends.
   * What isn't said stays. They can do everything any of their roles allows, their own or a team's.
   */
  update(
    p: Principal,
    principalId: string,
    access: { roles?: readonly string[]; teams?: readonly string[]; endsAt?: Date | null },
  ): void {
    this.host.allow(p, {
      can: "write",
      table: "people",
      to: "change people's roles and teams",
      confirm: true,
    });
    const target = worker(this.host, principalId);
    guardOwner(p, target, target.name);
    if (target.roles.includes("owner"))
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "the owner can already do everything, and a site always needs one",
      });
    const now = this.host.roleAssignments.teams(principalId).map((g) => g.id);
    const roles = [...new Set(access.roles ?? this.host.roleAssignments.by(principalId))];
    const teams = [...new Set(access.teams ?? now)];
    checkGiven(this.host, p, roles, teams, target.name);
    const before = this.host.db.principals.find({ id: principalId }).first()?.endsAt ?? null;
    // A date that isn't changing may be in the past, so an ended account's roles can still be edited.
    const same =
      access.endsAt === undefined ||
      (access.endsAt?.getTime() ?? null) === (before ? Date.parse(before) : null);
    const ends = same ? before : endDate(this.host, access.endsAt, target.name);
    this.host.change(() => {
      this.host.db.principals.find({ id: principalId }).set({ endsAt: ends });
      this.host.roleAssignments.set(principalId, roles);
      for (const g of now) if (!teams.includes(g)) this.host.roleAssignments.leave(g, principalId);
      for (const g of teams) if (!now.includes(g)) this.host.roleAssignments.join(g, principalId);
      const as = `${this.host.roleAssignments.inWords(roles, teams)}${ends ? `, until ${ends.slice(0, 10)}` : ""}`;
      this.host.audit(
        p,
        "person.role",
        principalId,
        `Gave ${target.name} this access: ${as}`,
        `Gave someone this access: ${as}`,
      );
    });
  }

  /**
   * Stop someone for now. It signs them out, so a stolen sign-in doesn't come back with them. Like
   * other ways to stop trouble, it doesn't ask for a passkey.
   */
  pause(p: Principal, id: string): void {
    this.setPaused(p, id, true);
  }

  /** Open their account again with the roles they had. That gives access, so it asks for a passkey. */
  resume(p: Principal, id: string): void {
    this.setPaused(p, id, false);
  }

  private setPaused(p: Principal, principalId: string, paused: boolean): void {
    const action = paused ? "pause someone's access" : "open someone's access again";
    if (paused) this.host.allow(p, { can: "write", table: "people", to: action });
    else this.host.allow(p, { can: "write", table: "people", to: action, confirm: true });
    const target = worker(this.host, principalId);
    guardOwner(p, target, target.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH003", { name: target.name, reason });
    if (principalId === p.id) throw stop("you can't pause yourself");
    if (target.roles.includes("owner")) throw stop("a site always needs its owner");
    this.host.change(() => {
      this.host.db.principals
        .find({ id: principalId })
        .set({ pausedAt: paused ? this.host.now() : null });
      if (paused) this.host.signIns.endAll(principalId);
      this.host.audit(
        p,
        "person.pause",
        principalId,
        paused ? `Paused ${target.name}'s access` : `Opened ${target.name}'s access again`,
        paused ? "Paused someone's access" : "Opened someone's access again",
      );
    });
  }

  /** Remove someone: they're signed out everywhere and their links stop working. Their work stays. */
  remove(p: Principal, principalId: string): void {
    this.host.allow(p, { can: "write", table: "people", to: "remove people", confirm: true });
    const target = worker(this.host, principalId);
    guardOwner(p, target, target.name);
    if (principalId === p.id)
      throw new ContentFlurryError("CF-AUTH003", {
        name: target.name,
        reason: "you can't remove yourself",
      });
    this.host.change(() => {
      this.host.db.principals
        .find({ id: principalId })
        .set({ removedAt: this.host.now(), email: null });
      this.host.signIns.endAll(principalId);
      this.host.asPerson(p).content.passkeys.remove({ personId: principalId });
      endKeys(this.host.db, keysMadeBy(this.host.db, principalId), this.host.now());
      this.host.db.shares.find({ principalId }).remove();
      dropViews(this.host.db, principalId);
      this.host.db.roleHolders.find({ holder: principalId }).remove();
      this.host.db.teamMembers.find({ principalId }).remove();
      this.host.changed(["names"]);
      this.host.db.invites
        .find({ principalId, usedAt: { $exists: false } })
        .set({ usedAt: this.host.now() });
      this.host.audit(
        p,
        "person.remove",
        principalId,
        `Removed ${target.name}`,
        "Removed a person",
      );
    });
  }

  /**
   * Everyone with access, and when the site last saw them, for checking who still needs it. It reads
   * what's kept anyway (sign-ins, passkeys and the activity log), so nothing new is stored.
   */
  review(p: Principal): {
    people: ReviewedPerson[];
    quietDays: number;
    last: { at: string; by: string } | null;
  } {
    const people = this.find(p);
    // No longer than the activity log goes back, or someone could look quiet only because it was cleared.
    const quietDays = Math.min(90, this.host.keepActivityDays);
    const since = new Date(Date.parse(this.host.now()) - quietDays * 86_400_000).toISOString();
    const last = this.host.db.auditLog.find({ action: "access.review" }).newest("at").first();
    const { content } = this.host.asPerson(p);
    return {
      people: people.map((person) => {
        const principalId = person.id;
        const at = [
          content.sessions.find({
            query: { personId: principalId },
            sort: { lastSeenAt: -1 },
            limit: 1,
          })[0]?.lastSeenAt,
          content.passkeys.find({
            query: { personId: principalId, lastUsedAt: { $exists: true } },
            sort: { lastUsedAt: -1 },
            limit: 1,
          })[0]?.lastUsedAt,
          this.host.db.auditLog.find({ principalId }).newest("at").first()?.at,
        ].reduce<string | null>(
          (last, time) => (time && (!last || time > last) ? time : last),
          null,
        );
        return {
          ...person,
          lastActiveAt: at,
          quiet: person.createdAt < since && (at === null || at < since),
        };
      }),
      quietDays,
      last: last ? { at: last.at, by: last.principalId } : null,
    };
  }

  /** Note in the activity log that someone went through who has access. */
  reviewed(p: Principal): void {
    this.host.allow(p, { can: "see", table: "people", to: "review who has access" });
    this.host.audit(p, "access.review", "", "Reviewed who has access");
  }

  /** The name someone shows on the site, or "" while they haven't chosen one. Their account's own name is never shown. */
  publicName(principalId: string): string {
    return (
      this.host.db.ask<{ n: string | null }>(
        "SELECT public_name AS n FROM principals WHERE id = ?",
        principalId,
      )[0]?.n ?? ""
    );
  }

  /** What visitors see on someone's posts: their public name, or else their first role. "" once they've left without one. */
  byline(principalId: string): string {
    const [role] = this.host.roleAssignments.all(principalId);
    return this.publicName(principalId) || (role ? this.host.roles.label(role) : "");
  }

  /** Choose your own. Anything goes, also an email address: it's theirs to show. Empty shows none. */
  setPublicName(p: Principal, raw: string): void {
    this.host.allow(p, { can: "anyone", to: "choose a public name", person: true });
    const name = plainName(raw);
    if (name.length > commentNameLength)
      throw new ContentFlurryError("CF-COM001", {
        reason: `the name is too long. The most is ${commentNameLength} characters`,
      });
    if (name === this.publicName(p.id)) return;
    this.host.change(() => {
      this.host.db.principals.find({ id: p.id }).set({ publicName: name || null });
      this.host.audit(
        p,
        "person.publicName",
        p.id,
        name ? "Changed the name visitors see" : "Took their name off the site",
      );
    });
    this.host.changed(["names", "comments"]);
  }

  /** Who works here now: names and roles, and never an address. A plugin needs `people:read:staff`. */
  names(p: Principal): { id: string; name: string; roles: string[] }[] {
    this.host.mayPlugin(p, "read");
    return this.atWork().map(({ id, name, roles }) => ({ id, name, roles }));
  }

  /** Email staff by role or id. An owner gets it with the site's other notices, if they want those. */
  email(
    p: Principal,
    which: { id?: unknown; role?: unknown },
    message: { subject: string; text: string },
  ): number {
    const onlyOwners = which.role === "owner" && p.people?.includes("email:owner");
    if (!onlyOwners) this.host.mayPlugin(p, "email");
    const found = this.atWork().filter(
      (s) =>
        (which.id === undefined || s.id === which.id) &&
        (which.role === undefined || s.roles.includes(String(which.role))),
    );
    const owners = found.filter((s) => s.roles.includes("owner"));
    const told = owners.length && this.host.emailOwner(p, message);
    const people = found.flatMap(({ email, roles }) =>
      email && !roles.includes("owner") ? [{ email, person: null }] : [],
    );
    return (
      (told ? owners.length : 0) +
      this.host.emailEach(p, people, { ...message, why: "you work on this site" })
    );
  }

  private atWork(): { id: string; name: string; email: string | null; roles: string[] }[] {
    return this.host.db.principals
      .find({ kind: "user", removedAt: { $exists: false } })
      .oldest("createdAt")
      .all()
      .filter((row) => !stopped(row, this.host.now()))
      .map(({ id, name, email }) => ({
        id,
        name,
        email,
        roles: this.host.roleAssignments.all(id),
      }));
  }

  /** Anyone can see their own; only someone who manages people can see another person's. Never an agent. */
  private personRow(p: Principal, id: string, action: string) {
    this.host.allow(p, {
      ...(p.id === id
        ? ({ can: "anyone" } as const)
        : ({ can: "write", table: "people" } as const)),
      to: action,
      person: true,
    });
    const row = this.host.db.ask<{
      id: string;
      name: string;
      createdAt: string;
      removedAt: string | null;
      endsAt: string | null;
      pausedAt: string | null;
    }>(
      `SELECT id, name, created_at, removed_at, ends_at, paused_at FROM principals WHERE id = ? AND kind = 'user'
         AND id NOT IN (SELECT principal_id FROM erasures)`,
      id,
    )[0];
    if (!row) throw new ContentFlurryError("CF-DOC001", { what: "person", id });
    return { ...row, roles: this.host.roleAssignments.all(id) };
  }

  /** Everything the site holds about a person, and nothing about anyone else. */
  export(p: Principal, id: string): PersonExport {
    const row = this.personRow(p, id, "download someone's data");
    if (id !== p.id)
      this.host.allow(p, {
        can: "see",
        table: "people",
        to: "download someone's data",
        confirm: true,
      });
    const all = <T>(sql: string, ...args: string[]) => this.host.db.ask<T>(sql, ...args);
    const activity = all<{
      at: string;
      principalId: string;
      action: string;
      target: string;
      summary: string;
      ip: string | null;
    }>(
      "SELECT at, principal_id, action, target, summary, ip FROM audit_log WHERE principal_id = ? OR for_id = ? OR target = ? ORDER BY at",
      id,
      id,
      id,
    );
    const documents = all<{
      id: string;
      type: string;
      status: string;
      createdAt: string;
      updatedAt: string;
      head: string;
    }>(
      `SELECT id, type, status, created_at, updated_at, COALESCE(draft_version_id, published_version_id) AS head
       FROM documents WHERE created_by = ? ORDER BY created_at`,
      id,
    );
    const data: PersonExport = {
      exportedAt: this.host.now(),
      account: {
        id: row.id,
        name: row.name,
        publicName: this.publicName(id),
        signInEmail: this.host.db.principals.find({ id }).first()?.email ?? null,
        roles: this.host.roleAssignments.by(id).map((r) => this.host.roles.label(r)),
        teams: this.host.roleAssignments.teams(id).map((g) => g.name),
        createdAt: row.createdAt,
        removedAt: row.removedAt,
        endsAt: row.endsAt,
        pausedAt: row.pausedAt,
      },
      passkeys: all<{ name: string; createdAt: string; lastUsedAt: string | null }>(
        "SELECT name, created_at, last_used_at FROM passkeys WHERE person_id = ? ORDER BY created_at",
        id,
      ).map((k) => ({ name: k.name, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt })),
      keys: all<{
        name: string;
        createdAt: string;
        expiresAt: string;
        lastUsedAt: string | null;
      }>(
        "SELECT p.name, k.created_at, k.expires_at, k.last_used_at FROM api_keys k JOIN principals p ON p.id = k.principal_id WHERE k.made_by = ? ORDER BY k.created_at",
        id,
      ).map((k) => ({
        name: k.name,
        createdAt: k.createdAt,
        expiresAt: k.expiresAt,
        lastUsedAt: k.lastUsedAt,
      })),
      webhooks: all<{ name: string; url: string; createdAt: string }>(
        "SELECT name, url, created_at FROM webhooks WHERE made_by = ? ORDER BY created_at",
        id,
      ).map((w) => ({ name: w.name, url: w.url, createdAt: w.createdAt })),
      sessions: all<{
        device: string;
        createdAt: string;
        lastSeenAt: string;
        expiresAt: string;
      }>(
        "SELECT device, created_at, last_seen_at, expires_at FROM sessions WHERE person_id = ? ORDER BY created_at",
        id,
      ).map((s) => ({
        device: s.device,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
      })),
      activity: activity.map((e) => ({
        at: e.at,
        action: e.action,
        // What they did to another person's account is about that person too, so it isn't spelled out.
        summary:
          e.action.startsWith("person.") && e.target !== id
            ? "Managed another person's account"
            : e.summary,
        address: e.principalId === id ? e.ip : null,
      })),
      documents: documents.map((d) => ({
        id: d.id,
        type: d.type,
        status: d.status,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        // A download is no way around the fields their role hides.
        data: this.host.readable(p, { id: d.id, type: d.type, createdBy: id }, d.head),
      })),
      edits: all<{ documentId: string; createdAt: string }>(
        `SELECT v.document_id, v.created_at FROM versions v JOIN documents d ON d.id = v.document_id
         WHERE v.created_by = ? AND d.created_by != ? ORDER BY v.created_at`,
        id,
        id,
      ).map((v) => ({ documentId: v.documentId, at: v.createdAt })),
      images: all<{ id: string; filename: string; alt: string; createdAt: string }>(
        "SELECT id, filename, alt, created_at FROM media WHERE created_by = ? ORDER BY created_at",
        id,
      ).map((m) => ({ id: m.id, filename: m.filename, alt: m.alt, createdAt: m.createdAt })),
      sharedWithThem: all<{ documentId: string; createdAt: string }>(
        "SELECT document_id, created_at FROM shares WHERE principal_id = ? ORDER BY created_at",
        id,
      ).map((r) => ({ documentId: r.documentId, at: r.createdAt })),
      savedViews: all<{ type: string; name: string; query: string; shared: number }>(
        "SELECT type, name, query, shared FROM saved_views WHERE principal_id = ? ORDER BY id",
        id,
      ).map((v) => ({ list: v.type, name: v.name, query: v.query, shared: v.shared === 1 })),
    };
    this.host.audit(
      p,
      "person.export",
      id,
      p.id === id ? "Downloaded their own data" : "Downloaded a person's data",
    );
    return data;
  }

  /** People who were removed but not yet erased. */
  former(p: Principal): { id: string; name: string; removedAt: string }[] {
    this.host.allow(p, { can: "see", table: "people", to: "see who was removed" });
    const rows = this.host.db.ask<{
      id: string;
      name: string;
      removedAt: string;
    }>(`SELECT id, name, removed_at FROM principals WHERE kind = 'user' AND removed_at IS NOT NULL
         AND id NOT IN (SELECT principal_id FROM erasures) ORDER BY removed_at DESC`);
    return rows.map((r) => ({ id: r.id, name: r.name, removedAt: r.removedAt }));
  }

  /** What a person made here, for choosing what happens to it. */
  work(p: Principal, id: string): PersonWork {
    this.host.allow(p, { can: "see", table: "people", to: "see a person's work" });
    this.personRow(p, id, "see a person's work");
    const rows = this.host.db.ask<{
      id: string;
      type: string;
      pub: string | null;
      deletedAt: string | null;
      head: string;
    }>(
      `SELECT id, type, published_version_id AS pub, deleted_at, COALESCE(draft_version_id, published_version_id) AS head
         FROM documents WHERE created_by = ? ORDER BY updated_at DESC`,
      id,
    );
    const images = this.host.db.media.find({ createdBy: id }).count();
    return {
      documents: rows.map((r) => {
        return {
          id: r.id,
          type: r.type,
          title: this.host.titleIn(r.head, r.type),
          live: Boolean(r.pub) && !r.deletedAt,
          trashed: Boolean(r.deletedAt),
        };
      }),
      images,
    };
  }

  /**
   * Erase a person: their name, sign-ins, passkeys and addresses go, and a placeholder stands where
   * their name was. `deleteDocuments` are the items of theirs to delete for good, with the images
   * they uploaded that nothing left uses; everything else stays under the placeholder (D-064).
   * Can't be undone, so AI agents never can, whatever their roles say.
   */
  erase(
    p: Principal,
    id: string,
    input: { choice: EraseChoice; deleteDocuments?: readonly string[] },
  ): { placeholder: string; documents: number; images: number } {
    this.host.allow(p, {
      can: "write",
      table: "people",
      to: "erase a person's data",
      confirm: true,
    });
    const row = this.personRow(p, id, "erase a person's data");
    guardOwner(p, row, row.name);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-AUTH005", { name: row.name, reason });
    if (id === p.id || row.roles.includes("owner"))
      throw stop("the owner's account, or your own, can't be erased here");
    if (!["asked", "agreed", "rights"].includes(input.choice))
      throw stop("say what happens to their work first");
    const ids = [...new Set(input.choice === "asked" ? (input.deleteDocuments ?? []) : [])];
    const docs = ids.map((docId) => {
      const d = this.host.db.documents.find({ id: docId }).first();
      if (!d || d.createdBy !== id) throw stop("one of the chosen items isn't theirs");
      return d;
    });
    // Deleting something another page still links to would break that page, so it's the owner's to fix.
    const gone = new Set(ids);
    const users = new Set(
      ids.flatMap((docId) => this.host.whereUsed(docId)).filter((u) => !gone.has(u)),
    );
    if (users.size)
      throw stop(
        `${users.size} other ${users.size === 1 ? "item still links" : "items still link"} to work you chose to delete`,
      );

    const at = this.host.now();
    let placeholder = "";
    let images: string[] = [];
    // Freed pages are overwritten, so deleted text can't be read back out of the database file.
    this.host.db.exec("PRAGMA secure_delete = ON");
    try {
      this.host.change(() => {
        const n = this.host.db.erasures.count();
        placeholder = `Former member ${n + 1}`;
        purgeDocuments(this.host.db, ids);
        if (input.choice === "asked") images = this.host.unusedImagesOf(id);
        for (const m of images) this.host.db.media.find({ id: m }).remove();
        this.host.rewriteLog(() => scrubPerson(this.host.db, id, placeholder, at));
        this.host.db.erasures.add({
          principalId: id,
          placeholder,
          at,
          documents: ids,
          media: images,
        });
        const why = {
          asked: `their work was deleted at their request (${ids.length} items, ${images.length} images)`,
          agreed: "their work stays, with their agreement",
          rights: "their work stays, because the site holds the rights to it",
        }[input.choice];
        this.host.audit(p, "person.erase", id, `Erased ${placeholder}: ${why}`);
      });
      this.host.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.host.db.exec("PRAGMA secure_delete = OFF");
    }
    this.host.removeImageFiles(images);
    for (const d of docs) this.host.itemChanged(d.type, d.id);
    return { placeholder, documents: ids.length, images: images.length };
  }
}
