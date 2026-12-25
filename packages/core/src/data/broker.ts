import type { Content as KindContent } from "@contentflurry/schema/content";
import type { Principal } from "../access/principal.ts";
import { all } from "../access/role.ts";
import { seenByVisitors, startingRoles, visitorsRole } from "../access/starting-roles.ts";
import type { Content } from "../collections/asking.ts";
import { textOf } from "../content/search.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { ContentService } from "../services/content.ts";
import { keptAbout } from "./about-people.ts";
import { Activity, Errors } from "./activity.ts";
import { Addresses } from "./addresses.ts";
import { endedKeyDays } from "./api-keys.ts";
import { approvableActions } from "./approvable-actions.ts";
import { Approvals } from "./approvals.ts";
import type { BrokerOptions } from "./broker/store.ts";
import { Subjects } from "./broker/subjects.ts";
import { Cdn } from "./cdn.ts";
import { type CommentHost, Comments } from "./comments.ts";
import { Counts } from "./counts.ts";
import { endKeys } from "./erase.ts";
import { Groups } from "./groups.ts";
import { Imports } from "./imports.ts";
import { Insights } from "./insights.ts";
import { type MemberHost, Members } from "./members.ts";
import { PluginStorage } from "./plugin-storage.ts";
import { type AboutHost, anonymizeAbout, Records } from "./records.ts";
import { Redirects } from "./redirects.ts";
import { Remembered } from "./remembered.ts";
import { Subscribers } from "./subscribers.ts";
import { Users } from "./users.ts";
import { Views } from "./views.ts";

/**
 * The only path to data (invariant 1). Every method takes the calling principal and
 * checks permissions here, never in callers (invariant 2).
 *
 * It's one class, written in layers: each file in `broker/` covers one area and builds on the ones
 * before it, in the order the README lists. A layer can only use what's under it, so there are no
 * circles to follow. What isn't content is grouped by subject, such as `roles` and `images`: classes
 * that stand on their own and get only what they need from here (D-229).
 */
export class Broker extends Subjects {
  /**
   * Everything the site keeps, asked as `p`: its collections, such as `content.redirects`, and every
   * kind of content, such as `content.posts`, the same calls a plugin or theme makes. Each request is
   * checked by `p`'s roles, whoever makes it (D-253).
   *
   *     await site.asPerson(p).content.posts.create({ title: "Hello" });
   *     site.asPerson(p).content.redirects.find({});
   */
  /**
   * Who a plugin's calls run as: what the owner approved for it and its own kinds. The plugin host
   * says, when the site starts with plugins.
   */
  pluginAs: ((name: string) => Principal) | null = null;

  /**
   * Everything the site keeps, asked as a plugin, as its own calls are: `site.asPlugin("hearts")`.
   * Inside a plugin, `content` is already this.
   */
  asPlugin(name: string): { content: Content & KindContent } {
    if (!this.pluginAs)
      throw new ContentFlurryError("CF-PLG002", { name, reason: "this site runs no plugins" });
    return this.asPerson(this.pluginAs(name));
  }

  override asPerson(p: Principal): { content: Content & KindContent } {
    const collections = super.asPerson(p).content;
    const kinds = new ContentService(this, p).client();
    const content = new Proxy(collections, {
      get: (own, name) =>
        typeof name === "string" && !Object.hasOwn(own, name)
          ? (kinds as Record<string, unknown>)[name]
          : Reflect.get(own, name),
    });
    return { content: content as Content & KindContent };
  }

  constructor(options: BrokerOptions) {
    super(options);
    this.kinds.apply();
    this.fields.apply();
    if (!this.db.ask("SELECT 1 FROM search LIMIT 1").length) this.search.indexAll();
    // A new site starts with some roles. They're the site's own from then on.
    if (!this.db.principals.any() && !this.db.roles.any()) {
      const at = this.now();
      this.tx(() => {
        for (const [id, role] of Object.entries(startingRoles))
          this.db.roles.add({
            id,
            ...role,
            permissions: [...role.permissions],
            createdAt: at,
            updatedAt: at,
          });
      });
    }
    // Every site has its visitors, which can't be removed.
    if (!this.db.roles.find({ id: visitorsRole }).any()) {
      const at = this.now();
      this.db.roles.add({
        id: visitorsRole,
        name: "Visitors",
        description: "Anyone who opens the site, signed in or not",
        permissions: seenByVisitors([all]),
        createdAt: at,
        updatedAt: at,
      });
    }
  }

  /** Visitors with an account on the public site. */
  readonly members = new Members(this.memberHost());

  /** Groups of members, such as Supporters, which open pages kept for them. */
  readonly groups = new Groups(this.context());

  /** Everyone who uses the public site, by kind, with the kinds plugins keep (D-220). */
  readonly users = new Users({
    ...this.context(),
    forgetAbout: (email, types) => void anonymizeAbout(this.aboutHost(), email, types),
    emailEach: (p, people, message) => this.mailEach(p, people, message),
  });

  /** What members write under pages. */
  readonly comments = new Comments(this.commentHost());

  /** Changes an AI helper asks for, which a person approves one at a time with their passkey (D-250). */
  readonly approvals = new Approvals({
    actions: approvableActions({ webhooks: this.webhooks, offsite: this.offsite }),
    now: () => Date.parse(this.now()),
    mayAskFor: (p, table) => this.mayAskFor(p, table),
    helper: (id, person) => this.principal({ id, kind: "agent", name: id, for: { id: person } }),
    withApproval: (p, table, make) => this.withApproval(p, table, make),
    audit: (...line) => this.audit(...line),
  });

  /** People who get an email when something new is published. */
  readonly subscribers = new Subscribers({
    ...this.context(),
    plugin: (p, verb) => this.users.may(p, verb, "subscribers"),
    mailIsOn: () => this.mail.isOn(),
    zone: () => this.zone(),
    pageTypes: () => this.pageTypes(),
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
    changed: (tags) => this.emitTags(tags),
  });

  /** Where each kind of page lives. */
  readonly addresses = new Addresses({
    ...this.context(),
    usualPrefixes: this.usualPrefixes,
    chosenPrefixes: () => this.chosenPrefixes(),
    forgetPrefixes: () => {
      this.prefixes = null;
    },
    one: (type) => this.one(type),
    changed: (tags) => this.emitTags(tags),
  });

  /** Old addresses, and where they lead now. */
  readonly redirects = new Redirects({
    ...this.context(),
    defaultLocale: this.defaultLocale,
    changed: (tags) => this.emitTags(tags),
  });

  /** What came from another site. */
  readonly imports = new Imports(this.context());

  /** Records about people, and how long the law says to keep them. */
  readonly records = new Records({
    ...this.aboutHost(),
    one: (type) => this.one(type),
    erase: (run) => this.erase(run),
    forgotten: (email) => {
      this.groups.forget(email);
      this.users.forget(email);
    },
  });

  /** What everyone did here, and who signed in. */
  readonly activity = new Activity({
    ...this.context(),
    record: (event) => this.recordSecurity(event),
    seal: this.activitySeal,
    keepActivityDays: this.keepActivityDays,
  });

  /** What went wrong on the server. */
  readonly errors = new Errors({
    ...this.context(),
    record: (event) => this.recordSecurity(event),
    log: this.errorLog,
  });

  /** Letting Cloudflare keep copies of pages. */
  readonly cdn = new Cdn(this.context());

  /** Numbers plugins keep, such as stock, changed all or nothing (D-207). */
  readonly counts = new Counts(this.context());

  /** Small things plugins keep for themselves (D-225). */
  readonly storage = new PluginStorage({
    ...this.context(),
    changed: (tags) => this.emitTags(tags),
  });

  /** What plugins keep for visitors who haven't signed in, such as a cart (D-208). */
  readonly remembered = new Remembered(this.context());

  /** What plugins record, every total about an item, and the orders of lists that come from them. */
  readonly insights = new Insights({
    ...this.context(),
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
    today: () => this.today(),
    changed: (tags) => this.emitTags(tags),
  });

  /** How often pages are read. */
  readonly views = new Views({
    ...this.context(),
    today: () => this.today(),
    wordsIn: (id) => {
      // It may have been taken down while someone was still reading.
      if (!this.livePath(id)) return 0;
      const { type, data } = this.load(id, "published");
      const text = Object.entries(this.typeDef(type).fields).map(([name, field]) =>
        field.kind === "richText" && !field.sensitive ? textOf(data[name]) : "",
      );
      return text.join(" ").split(/\s+/).filter(Boolean).length;
    },
    titleOf: (id) => this.liveTitle(id),
    pathOf: (id) => this.livePath(id),
    isOpen: (id) =>
      this.livePath(id) !== null && this.db.documents.find({ id, audience: "everyone" }).any(),
    isShown: (id) => {
      const status = { $in: ["published" as const, "published_with_changes" as const] };
      const live = { id, status, audience: "everyone" as const, deletedAt: { $exists: false } };
      const def = this.types[this.db.documents.find(live).first()?.type ?? ""];
      return Boolean(def?.drafts) && !def?.route;
    },
    changed: (tags) => this.emitTags(tags),
    seesReaders: (p) => this.decisions.holds(p, "see", "readers"),
    rank: () => this.insights.rank(),
  });

  /** The day it is where the site is, such as `2026-12-01`. */
  today(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: this.zone() }).format(this.clock());
  }

  /** The types with pages of their own. */
  private pageTypes(): string[] {
    return Object.entries(this.types).flatMap(([type, def]) =>
      def.route && !this.collectedTypes.has(type) ? [type] : [],
    );
  }

  private commentHost(): CommentHost {
    return {
      ...this.context(),
      members: () => this.members,
      looksAfter: (p) => this.decisions.holds(p, "write", "comments"),
      mayRead: (p) => this.decisions.holds(p, "read", "comments"),
      opens: (p, page) => page.publishedVersionId !== null && this.decisions.opens(p, page),
      seesMembers: (p) => this.decisions.holds(p, "see", "members"),
      publicName: (id) => this.staff.publicName(id),
      roleOn: (p, id) => {
        if (this.row(id).createdBy === p.id) return "author";
        const roles = this.roleAssignments.all(p.id);
        return roles.includes("editor") && !roles.includes("owner") && !roles.includes("manager")
          ? "editor"
          : "team";
      },
      pageTypes: () => this.pageTypes(),
      titleOf: (id) => this.liveTitle(id),
      pathOf: (id) => this.livePath(id),
      tellOwner: (message) => void this.ownerMail.tell("comment", message),
      hearAbout: () => this.mail.hearAbout("comment"),
      // `comments:all` is for what lists those of every page, such as “Latest comments”.
      changed: (tags) => this.emitTags([...tags, "comments:all"]),
    };
  }

  private aboutHost(): AboutHost {
    return {
      ...this.context(),
      types: this.types,
      plain: this.plain,
      changed: (tags) => this.emitTags(tags),
    };
  }

  private memberHost(): MemberHost {
    return {
      ...this.context(),
      record: (event) => this.recordSecurity(event),
      tellOwner: (message) => void this.ownerMail.tell("access", message),
      mailIsOn: () => this.mail.isOn(),
      comments: () => this.comments,
      groups: () => this.groups,
      insights: () => this.insights,
      users: () => this.users,
      keptAbout: (email) => keptAbout(this.db, this.plain, this.types, email),
      forgetAbout: (email) => void anonymizeAbout(this.aboutHost(), email),
      changed: () => this.emitTags(["members"]),
    };
  }

  protected override mailNeededBy(): string | null {
    if (this.members.settings()) return "members sign in by email. Turn members off first";
    return this.subscribers.settings()
      ? "subscribers get your new posts by email. Turn subscribers off first"
      : null;
  }

  protected override mayPlugin(p: Principal, verb: "read" | "email"): void {
    this.users.may(p, verb, "staff");
  }

  protected override hears(p: Principal, email: string): boolean {
    return this.users.hearsFrom(p.id, email);
  }

  pruneSignIns(): number {
    const now = this.now();
    const sessions =
      this.signIns.prune() +
      this.emailSignIn.prune() +
      this.db.usedLinks.find({ expiresAt: { $lte: now } }).remove();
    const invites = this.db.invites
      .find({ usedAt: { $exists: true } }, { expiresAt: { $lte: now } })
      .remove();
    const old = new Date(Date.parse(now) - endedKeyDays * 86_400_000).toISOString();
    const keys = this.db.apiKeys.find({ expiresAt: { $lte: old } }).all();
    this.tx(() =>
      endKeys(
        this.db,
        keys.map((k) => k.principalId),
        now,
      ),
    );
    return sessions + invites + keys.length + this.members.prune() + this.comments.prune();
  }
}
