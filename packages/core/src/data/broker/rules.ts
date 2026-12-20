import type { Principal } from "../../access/principal.ts";
import { checksFor, type readyChecks, readyFixes } from "../../checks/ready.ts";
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
} from "../../checks/rules.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine } from "../mail.ts";
import type { PublishItem, PublishVerdict } from "../plugin-jobs.ts";
import { scheduler, uuidv7 } from "./helpers.ts";
import { Search } from "./search.ts";
import type { Data, DocRow } from "./types.ts";

/** The rule a site starts with for each ready-made check, off until someone sets it. */
const readyRule = (type: string, check: (typeof readyChecks)[number]) => ({
  id: `ready:${type}:${check}`,
  rule: { type, when: [], must: [{ check }] } satisfies Rule,
});

/** What has to be right before something goes live, and warnings from plugins (D-155, D-113). */
export abstract class Rules extends Search {
  /** Whether this person may choose the rules. Only people can, never an agent, a key or a plugin. */
  maySetRules(p: Principal): boolean {
    return p.kind === "user" && this.holds(p, "write", "settings");
  }

  private allowRules(p: Principal): void {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "choose what has to be right before publishing",
      person: true,
    });
  }

  /** The rules that count for a kind of content, in words. Anyone who writes may know them. */
  rulesInWords(type: string): string[] {
    const words = { types: this.types, nameOf: this.liveName };
    return this.rulesOn(type).map(
      (r) => `${ruleSentence(r, words)}${r.level === "warn" ? " (Only a warning.)" : ""}`,
    );
  }

  private rulesOn(type: string): (Rule & { level: Unmet["level"] })[] {
    return this.savedRules().flatMap((r) =>
      r.type === type && (r.level === "warn" || r.level === "stop") && !r.broken
        ? [{ ...r, level: r.level }]
        : [],
    );
  }

  /** What this draft still needs before it can be published, and what's only a warning. */
  unmetRules(p: Principal, id: string): Unmet[] {
    const row = this.row(id);
    this.allow(p, {
      can: "see",
      table: row.type,
      to: `see drafts of this ${this.one(row.type)}`,
      record: row,
    });
    return row.draftVersionId ? this.unmetIn(row.type, this.versionData(row.draftVersionId)) : [];
  }

  protected unmetIn(type: string, data: Data): Unmet[] {
    // Looking through a whole page takes a while, so it's done once, and only when a rule needs it.
    let found: ReturnType<typeof readyFixes> | undefined;
    const world = {
      types: this.types,
      nameOf: this.liveName,
      live: this.liveData,
      found: () =>
        (found ??= readyFixes(
          this,
          { type, data: this.withoutSensitive(type, data) },
          this.siteUrl,
        )),
    };
    const all = this.rulesOn(type).flatMap((r) =>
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
    const row = this.db.ask<{ data: string }>(
      "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.audience = 'everyone' AND d.deleted_at IS NULL",
      id,
      type,
    )[0];
    return row && oneLine(textOf((JSON.parse(row.data) as Data)[this.titleOf(type)]), 80);
  };

  /** Only for checking a rule; what's in it is never shown. */
  private readonly liveData = (type: string, id: string): Data | undefined => {
    const row = this.db.ask<{ data: string }>(
      "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.deleted_at IS NULL",
      id,
      type,
    )[0];
    return row && (JSON.parse(row.data) as Data);
  };

  private ruleIdeas: () => { plugin: string; name: string; rule: Rule }[] = () => [];

  /** The plugin host says which rules the plugins that are on would like. */
  setRuleIdeas(ideas: () => { plugin: string; name: string; rule: Rule }[]): void {
    this.ruleIdeas = ideas;
  }

  private savedRules(): SavedRule[] {
    return this.db.rules.all().map((row) => ({
      ...row.rule,
      id: row.id,
      level: row.level,
      ready: row.id.startsWith("ready:"),
      from: row.origin?.startsWith("plugin:") ? (row.origin.split(":")[1] ?? null) : row.origin,
      // A rule about something that's gone could never be met, so it counts for nothing and says so.
      broken: ruleProblem(row.rule, this.types, this.roles.types()),
    }));
  }

  /**
   * Every rule there is: the ready-made ones first, then those people on this site put together, and
   * what's suggested to them (D-115). A ready-made one or a plugin's idea isn't stored until someone
   * decides about it, so a plugin's goes when the plugin does.
   */
  rules(p: Principal): SavedRule[] {
    this.allowRules(p);
    const saved = this.savedRules();
    const allowed = this.roles.types();
    const ready = allowed.flatMap((type) =>
      checksFor(this.typeDef(type)).map((check): SavedRule => {
        const { id, rule } = readyRule(type, check);
        const known = saved.find((r) => r.id === id);
        return known ?? { ...rule, id, level: "off", ready: true, from: null, broken: null };
      }),
    );
    const decided = new Set(this.db.rules.all().map((row) => row.origin));
    const ideas = this.ruleIdeas().flatMap(({ plugin, name, rule }): SavedRule[] => {
      const id = `plugin:${plugin}:${name}`;
      // One about content this site doesn't have is of no use here.
      if (decided.has(id) || ruleProblem(rule, this.types, allowed, true)) return [];
      const broken = ruleProblem(rule, this.types, allowed);
      return [{ ...cleanRule(rule), id, level: "waiting", ready: false, from: plugin, broken }];
    });
    return [...ready, ...saved.filter((r) => !r.ready), ...ideas];
  }

  private oneRule(p: Principal, id: string): SavedRule {
    const rule = this.rules(p).find((r) => r.id === id);
    if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
    return rule;
  }

  private putRule(
    rule: Rule,
    id: string | undefined,
    level: SavedRule["level"],
    origin: string | null = null,
  ): string {
    const idea = id?.startsWith("plugin:") ? id : null;
    const key = id && !idea ? id : uuidv7();
    const said = { rule: cleanRule(rule), level };
    const known = this.db.rules.find({ id: key });
    if (known.any()) known.set(said);
    else this.db.rules.add({ id: key, ...said, origin: idea ?? origin });
    return key;
  }

  /** Save a rule, new, changed or suggested. It counts from the next time something is published. */
  saveRule(p: Principal, rule: Rule, level: RuleLevel = "stop", id?: string): string {
    this.allowRules(p);
    const ready = id && this.oneRule(p, id).ready;
    const reason =
      (ready ? "a ready-made one can only be turned on or off" : null) ??
      ruleProblem(rule, this.types, this.roles.types()) ??
      (!id && this.savedRules().filter((r) => !r.ready).length >= 100
        ? "a site can have 100 of these"
        : null);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    return this.change(() => {
      this.audit(
        p,
        "rule.save",
        `type:${rule.type}`,
        `${id ? "Changed" : "Made"} a rule for publishing every ${rule.type}, set to ${level}`,
      );
      return this.putRule(rule, id, level);
    });
  }

  /** Set rules to off, warn or stop. Setting a suggestion to off turns it down. */
  setRules(p: Principal, levels: Record<string, RuleLevel>): void {
    const all = this.rules(p);
    const changes = Object.entries(levels).flatMap(([id, level]) => {
      const rule = all.find((r) => r.id === id);
      if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
      if (rule.level === level) return [];
      if (level !== "off" && rule.broken)
        throw new ContentFlurryError("CF-DOC013", { reason: rule.broken });
      return [{ rule, level }];
    });
    if (!changes.length) return;
    this.change(() => {
      for (const { rule, level } of changes) {
        this.putRule(rule, rule.id, level);
        this.audit(
          p,
          "rule.set",
          `type:${rule.type}`,
          `Set ${rule.ready ? `the rule about ${rule.id.split(":")[2]}` : "a rule"} for publishing every ${rule.type} to ${level}`,
        );
      }
    });
  }

  removeRule(p: Principal, id: string): void {
    const rule = this.oneRule(p, id);
    if (rule.ready || id.startsWith("plugin:"))
      throw new ContentFlurryError("CF-DOC013", {
        reason: "this one can be turned off, but not deleted",
      });
    this.change(() => {
      this.db.rules.find({ id }).remove();
      this.audit(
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
  suggestRule(p: Principal, rule: Rule): { id: string; says: string; level: SavedRule["level"] } {
    const reason = ruleProblem(rule, this.types, this.roles.types(), true);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    this.allow(p, { can: "write", table: rule.type, to: `suggest a rule for every ${rule.type}` });
    const clean = cleanRule(rule);
    const says = ruleSentence(clean, { types: this.types, nameOf: this.liveName });
    const now = this.savedRules();
    const same = now.find((r) => JSON.stringify(cleanRule(r)) === JSON.stringify(clean));
    if (same) return { id: same.id, says, level: same.level };
    if (
      now.filter((r) => r.level === "waiting").length >= 20 ||
      now.filter((r) => !r.ready).length >= 100
    )
      throw new ContentFlurryError("CF-DOC013", {
        reason: "there are too many already. Ask the owner to decide about those first",
      });
    const id = this.change(() => {
      this.audit(
        p,
        "rule.suggest",
        `type:${rule.type}`,
        `Suggested a rule for publishing every ${rule.type}`,
      );
      return this.putRule(clean, undefined, "waiting", "agent");
    });
    return { id, says, level: "waiting" };
  }

  // ---------- plugins that check before publishing (D-113) ----------

  private publishCheck: (item: PublishItem, ahead: boolean) => PublishVerdict[] = () => [];

  /** The plugin host runs the checks of plugins that are on and approved to do so. */
  setPublishCheck(check: (item: PublishItem, ahead: boolean) => PublishVerdict[]): void {
    this.publishCheck = check;
  }

  /** Only what has a page of its own, not the site's settings or design. */
  protected askPlugins(
    row: DocRow,
    data: Data,
    path: string | null,
    ahead = false,
  ): PublishVerdict[] {
    if (!this.typeDef(row.type).route || this.collectedTypes.has(row.type)) return [];
    return this.publishCheck(
      { id: row.id, type: row.type, path, live: Boolean(row.publishedVersionId), data },
      ahead,
    );
  }

  /** What plugins would say if this draft were published now. */
  publishWarnings(p: Principal, id: string): PublishVerdict[] {
    const row = this.row(id);
    this.allow(p, {
      can: "see",
      table: row.type,
      to: `see drafts of this ${this.one(row.type)}`,
      record: row,
    });
    if (!row.draftVersionId) return [];
    return this.askPlugins(row, this.versionData(row.draftVersionId), null, true).filter(
      (s) => s.reasons.length,
    );
  }

  /** Nobody was there to read it, so the owner hears afterwards. */
  protected warnedOnSchedule(id: string, title: string, said: string): void {
    this.audit(
      scheduler,
      "content.schedule.warned",
      id,
      `Published on schedule with a warning: ${said}`,
    );
    this.ownerMail.tell("problem", {
      subject: `“${title}” went live on schedule with a warning`,
      text: `${said} It's on your site now.`,
      path: `/admin/edit/${id}`,
    });
  }

  protected checkFailed(plugin: string, problem: string): void {
    const first = !this.db.pluginJobs.stuck({ plugin }).any();
    this.pluginJobs.add(
      { plugin, kind: "check", name: "publish", data: {}, depth: 0 },
      problem.slice(0, 500),
    );
    if (first)
      this.ownerMail.tell("problem", {
        subject: `The ${oneLine(plugin, 60)} plugin couldn't check something before it was published`,
        text: "It was published without that check. Open Plugins to see what went wrong.",
        path: "/admin/plugins",
      });
  }

  /**
   * What didn't go live at its time, or did with a plugin's warning (`live`), and hasn't been changed
   * or published since. A warning is only worth showing for a week.
   */
  scheduleTroubles(
    p: Principal,
  ): { id: string; type: string; title: string; why: string; live: boolean }[] {
    const week = new Date(Date.parse(this.now()) - 7 * 86_400_000).toISOString();
    const since = new Date(Date.parse(this.now()) - 30 * 86_400_000).toISOString();
    const rows = this.db.ask<{ id: string; summary: string }>(
      `SELECT d.id, a.summary FROM audit_log a JOIN documents d ON d.id = a.target
         WHERE a.at >= d.updated_at AND d.deleted_at IS NULL
           AND ((a.action = 'content.schedule.skip' AND a.at > ? AND d.draft_version_id IS NOT NULL)
             OR (a.action = 'content.schedule.warned' AND a.at > ? AND d.draft_version_id IS NULL AND d.published_version_id IS NOT NULL))
           AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.document_id = d.id)
         GROUP BY d.id HAVING a.rowid = max(a.rowid) ORDER BY a.rowid DESC LIMIT 20`,
      since,
      week,
    );
    return rows.flatMap(({ id, summary }) => {
      const row = this.row(id);
      if (!this.holds(p, "see", row.type, row)) return [];
      const live = !row.draftVersionId;
      const data = this.versionData((row.draftVersionId ?? row.publishedVersionId) as string);
      return [
        {
          id,
          type: row.type,
          live,
          title: textOf(data[this.titleOf(row.type)]) || "(untitled)",
          why: summary.replace(/^[^:]*: /, ""),
        },
      ];
    });
  }
}
