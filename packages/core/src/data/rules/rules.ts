import type { ContentType } from "@contentflurry/schema";
import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { checksFor, type readyChecks, readyFixes } from "../../proofreading/ready.ts";
import {
  cleanRule,
  type NameOf,
  type Rule,
  type RuleLevel,
  ruleFixes,
  ruleProblem,
  ruleSentence,
  type SavedRule,
  type Unmet,
} from "../../proofreading/rules.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type { Reading } from "../broker/reading.ts";
import type { Data, DocRow } from "../broker/types.ts";
import { oneLine } from "../mail.ts";
import type { BrokerHost } from "../members.ts";
import type { Roles } from "../staff/roles.ts";

/** The rule a site starts with for each ready-made check, off until someone sets it. */
const readyRule = (type: string, check: (typeof readyChecks)[number]) => ({
  id: `ready:${type}:${check}`,
  rule: { type, when: [], must: [{ check }] } satisfies Rule,
});

interface RuleHost extends BrokerHost {
  types: Record<string, ContentType>;
  siteUrl: string | undefined;
  roles: Roles;
  reading: Reading;
  holds(p: Principal, op: Operation, table: string, record?: DocRow): boolean;
  row(id: string): DocRow;
  versionData(id: string): Data;
  titleOf(type: string): string;
  one(type: string): string;
  typeDef(type: string): ContentType;
  withoutSensitive(type: string, data: Data): Data;
}

/** What has to be right before something goes live (D-155). */
export class Rules {
  private readonly host: RuleHost;

  constructor(host: RuleHost) {
    this.host = host;
  }

  /** Whether this person may choose the rules. Only people can, never an agent, a key or a plugin. */
  mayChange(p: Principal): boolean {
    return p.kind === "user" && this.host.holds(p, "write", "settings");
  }

  private checkMayChange(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "choose what has to be right before publishing",
      person: true,
    });
  }

  /** The rules that count for a kind of content, in words. Anyone who writes may know them. */
  inWords(type: string): string[] {
    const words = { types: this.host.types, nameOf: this.liveName };
    return this.on(type).map(
      (r) => `${ruleSentence(r, words)}${r.level === "warn" ? " (Only a warning.)" : ""}`,
    );
  }

  private on(type: string): (Rule & { level: Unmet["level"] })[] {
    return this.saved().flatMap((r) =>
      r.type === type && (r.level === "warn" || r.level === "stop") && !r.broken
        ? [{ ...r, level: r.level }]
        : [],
    );
  }

  /** What this draft still needs before it can be published, and what's only a warning. */
  unmet(p: Principal, id: string): Unmet[] {
    const row = this.host.row(id);
    this.host.allow(p, {
      can: "see",
      table: row.type,
      to: `see drafts of this ${this.host.one(row.type)}`,
      record: row,
    });
    return row.draftVersionId
      ? this.unmetIn(row.type, this.host.versionData(row.draftVersionId))
      : [];
  }

  /** The same for content that's about to go live. The broker has checked who asks by then. */
  unmetIn(type: string, data: Data): Unmet[] {
    // Looking through a whole page takes a while, so it's done once, and only when a rule needs it.
    let found: ReturnType<typeof readyFixes> | undefined;
    const world = {
      types: this.host.types,
      nameOf: this.liveName,
      live: this.liveData,
      found: () =>
        (found ??= readyFixes(
          this.host.reading,
          { type, data: this.host.withoutSensitive(type, data) },
          this.host.siteUrl,
        )),
    };
    const all = this.on(type).flatMap((r) =>
      ruleFixes(r, data, world).map((fix): Unmet => ({ ...fix, level: r.level })),
    );
    // Two rules can ask for the same thing. It's said once, and the strict one counts.
    const said = new Map<string, Unmet>();
    for (const u of all) if (u.level === "stop" || !said.has(u.fix)) said.set(u.fix, u);
    return [...said.values()].sort(
      (a, b) => Number(b.level === "stop") - Number(a.level === "stop"),
    );
  }

  /**
   * What everyone may know an item as. These words reach whoever publishes, Claude included, so
   * something that isn't live, or is only for members, isn't named.
   */
  private readonly liveName: NameOf = (type, id) => {
    const row = this.host.db.ask<{ data: string }>(
      "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.audience = 'everyone' AND d.deleted_at IS NULL",
      id,
      type,
    )[0];
    return row && oneLine(textOf((JSON.parse(row.data) as Data)[this.host.titleOf(type)]), 80);
  };

  /** Only for checking a rule; what's in it is never shown. */
  private readonly liveData = (type: string, id: string): Data | undefined => {
    const row = this.host.db.ask<{ data: string }>(
      "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.deleted_at IS NULL",
      id,
      type,
    )[0];
    return row && (JSON.parse(row.data) as Data);
  };

  private ideas: () => { plugin: string; name: string; rule: Rule }[] = () => [];

  /** The plugin host says which rules the plugins that are on would like. */
  setIdeas(ideas: () => { plugin: string; name: string; rule: Rule }[]): void {
    this.ideas = ideas;
  }

  private saved(): SavedRule[] {
    return this.host.db.rules.all().map((row) => ({
      ...row.rule,
      id: row.id,
      level: row.level,
      ready: row.id.startsWith("ready:"),
      from: row.origin?.startsWith("plugin:") ? (row.origin.split(":")[1] ?? null) : row.origin,
      // A rule about something that's gone could never be met, so it counts for nothing and says so.
      broken: ruleProblem(row.rule, this.host.types, this.host.roles.types()),
    }));
  }

  /**
   * Every rule there is: the ready-made ones first, then those people on this site put together, and
   * what's suggested to them (D-115). A ready-made one or a plugin's idea isn't stored until someone
   * decides about it, so a plugin's goes when the plugin does.
   */
  find(p: Principal): SavedRule[] {
    this.checkMayChange(p);
    const saved = this.saved();
    const allowed = this.host.roles.types();
    const ready = allowed.flatMap((type) =>
      checksFor(this.host.typeDef(type)).map((check): SavedRule => {
        const { id, rule } = readyRule(type, check);
        const known = saved.find((r) => r.id === id);
        return known ?? { ...rule, id, level: "off", ready: true, from: null, broken: null };
      }),
    );
    const decided = new Set(this.host.db.rules.all().map((row) => row.origin));
    const ideas = this.ideas().flatMap(({ plugin, name, rule }): SavedRule[] => {
      const id = `plugin:${plugin}:${name}`;
      // One about content this site doesn't have is of no use here.
      if (decided.has(id) || ruleProblem(rule, this.host.types, allowed, true)) return [];
      const broken = ruleProblem(rule, this.host.types, allowed);
      return [{ ...cleanRule(rule), id, level: "waiting", ready: false, from: plugin, broken }];
    });
    return [...ready, ...saved.filter((r) => !r.ready), ...ideas];
  }

  private known(p: Principal, id: string): SavedRule {
    const rule = this.find(p).find((r) => r.id === id);
    if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
    return rule;
  }

  private put(
    rule: Rule,
    id: string | undefined,
    level: SavedRule["level"],
    origin: string | null = null,
  ): string {
    const idea = id?.startsWith("plugin:") ? id : null;
    const key = id && !idea ? id : uuidv7();
    const said = { rule: cleanRule(rule), level };
    const known = this.host.db.rules.find({ id: key });
    if (known.any()) known.set(said);
    else this.host.db.rules.add({ id: key, ...said, origin: idea ?? origin });
    return key;
  }

  /** Save a rule, new, changed or suggested. It counts from the next time something is published. */
  save(p: Principal, rule: Rule, level: RuleLevel = "stop", id?: string): string {
    this.checkMayChange(p);
    const ready = id && this.known(p, id).ready;
    const reason =
      (ready ? "a ready-made one can only be turned on or off" : null) ??
      ruleProblem(rule, this.host.types, this.host.roles.types()) ??
      (!id && this.saved().filter((r) => !r.ready).length >= 100
        ? "a site can have 100 of these"
        : null);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    return this.host.change(() => {
      this.host.audit(
        p,
        "rule.save",
        `type:${rule.type}`,
        `${id ? "Changed" : "Made"} a rule for publishing every ${rule.type}, set to ${level}`,
      );
      return this.put(rule, id, level);
    });
  }

  /** Set rules to off, warn or stop. Setting a suggestion to off turns it down. */
  set(p: Principal, levels: Record<string, RuleLevel>): void {
    const all = this.find(p);
    const changes = Object.entries(levels).flatMap(([id, level]) => {
      const rule = all.find((r) => r.id === id);
      if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
      if (rule.level === level) return [];
      if (level !== "off" && rule.broken)
        throw new ContentFlurryError("CF-DOC013", { reason: rule.broken });
      return [{ rule, level }];
    });
    if (!changes.length) return;
    this.host.change(() => {
      for (const { rule, level } of changes) {
        this.put(rule, rule.id, level);
        this.host.audit(
          p,
          "rule.set",
          `type:${rule.type}`,
          `Set ${rule.ready ? `the rule about ${rule.id.split(":")[2]}` : "a rule"} for publishing every ${rule.type} to ${level}`,
        );
      }
    });
  }

  remove(p: Principal, id: string): void {
    const rule = this.known(p, id);
    if (rule.ready || id.startsWith("plugin:"))
      throw new ContentFlurryError("CF-DOC013", {
        reason: "this one can be turned off, but not deleted",
      });
    this.host.change(() => {
      this.host.db.rules.find({ id }).remove();
      this.host.audit(
        p,
        "rule.remove",
        `type:${rule.type}`,
        `Deleted a rule for publishing every ${rule.type}`,
      );
    });
  }

  /**
   * An agent suggests a rule. It counts for nothing until someone who manages the site turns it on.
   * The answer is the rule in our words, so the agent can check it says what was meant.
   */
  suggest(p: Principal, rule: Rule): { id: string; says: string; level: SavedRule["level"] } {
    const reason = ruleProblem(rule, this.host.types, this.host.roles.types(), true);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    this.host.allow(p, {
      can: "write",
      table: rule.type,
      to: `suggest a rule for every ${rule.type}`,
    });
    const clean = cleanRule(rule);
    const says = ruleSentence(clean, { types: this.host.types, nameOf: this.liveName });
    const now = this.saved();
    const same = now.find((r) => JSON.stringify(cleanRule(r)) === JSON.stringify(clean));
    if (same) return { id: same.id, says, level: same.level };
    if (
      now.filter((r) => r.level === "waiting").length >= 20 ||
      now.filter((r) => !r.ready).length >= 100
    )
      throw new ContentFlurryError("CF-DOC013", {
        reason: "there are too many already. Ask the owner to decide about those first",
      });
    const id = this.host.change(() => {
      this.host.audit(
        p,
        "rule.suggest",
        `type:${rule.type}`,
        `Suggested a rule for publishing every ${rule.type}`,
      );
      return this.put(clean, undefined, "waiting", "agent");
    });
    return { id, says, level: "waiting" };
  }
}
