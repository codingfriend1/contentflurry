import {
  cleanRule,
  type NameOf,
  type OwnRule,
  ownRuleFixes,
  ownRuleProblem,
  ruleSentence,
  type SavedRule,
} from "../../content/own-rules.ts";
import {
  type PublishRule,
  rulesFor,
  type UnmetRule,
  unmetRules,
} from "../../content/publish-rules.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { oneLine } from "../mail.ts";
import type { Principal } from "../permissions.ts";
import type { PublishItem, PublishVerdict } from "../plugin-jobs.ts";
import { scheduler, uuidv7 } from "./helpers.ts";
import { Search } from "./search.ts";
import type { Data, DocRow } from "./types.ts";

/** What a site asks for before something goes live: its own rules, and warnings from plugins (D-112, D-113). */
export abstract class Rules extends Search {
  /** The rules that are on, by type. Anyone who writes may know them; they're shown beside a draft. */
  publishRules(): Record<string, PublishRule[]> {
    const rows = this.db.prepare("SELECT type, rule FROM publish_rules").all() as {
      type: string;
      rule: PublishRule;
    }[];
    const on: Record<string, PublishRule[]> = {};
    for (const [type, def] of Object.entries(this.types)) {
      // In the order they're shown. A rule about a field that's gone counts for nothing.
      const rules = rulesFor(def).filter((rule) =>
        rows.some((r) => r.type === type && r.rule === rule),
      );
      if (rules.length) on[type] = rules;
    }
    return on;
  }

  /** Whether this person may choose the rules. Only people can, never an agent, a key or a plugin. */
  maySetPublishRules(p: Principal): boolean {
    return p.kind === "user" && this.holds(p, "principals:manage");
  }

  private requireRules(p: Principal): void {
    if (!this.maySetPublishRules(p))
      this.refuse(
        p,
        "site",
        "choose what has to be right before publishing",
        "only people who manage the site can",
      );
  }

  /** Choose the rules for the types named. They count from the next time something is published. */
  setPublishRules(p: Principal, wanted: Record<string, readonly string[]>): void {
    this.requireRules(p);
    const before = this.publishRules();
    this.tx(() => {
      for (const [type, rules] of Object.entries(wanted)) {
        const next = rulesFor(this.typeDef(type)).filter((rule) => rules.includes(rule));
        const now = before[type] ?? [];
        const added = next.filter((rule) => !now.includes(rule));
        const dropped = now.filter((rule) => !next.includes(rule));
        if (!added.length && !dropped.length) continue;
        this.db.prepare("DELETE FROM publish_rules WHERE type = ?").run(type);
        for (const rule of next)
          this.db.prepare("INSERT INTO publish_rules (type, rule) VALUES (?, ?)").run(type, rule);
        const said = [
          added.length ? `now has to have: ${added.join(", ")}` : "",
          dropped.length ? `no longer has to have: ${dropped.join(", ")}` : "",
        ];
        this.audit(
          p,
          "publish-rules.set",
          `type:${type}`,
          `Before publishing, every ${type} ${said.filter(Boolean).join("; ")}`,
        );
      }
    });
  }

  /** What this draft still needs before it can be published. */
  unmetRules(p: Principal, id: string): UnmetRule[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
    return row.draft_version_id
      ? this.unmetIn(row.type, this.versionData(row.draft_version_id))
      : [];
  }

  protected unmetIn(type: string, data: Data): UnmetRule[] {
    const own = this.savedRules()
      .filter((r) => r.type === type && r.on && !r.broken)
      .flatMap((r) =>
        ownRuleFixes(r, data, { types: this.types, nameOf: this.liveName, live: this.liveData }),
      )
      .map((fix) => ({ rule: "own" as const, fix }));
    return [
      ...unmetRules(this, { type, data }, this.publishRules()[type] ?? [], this.siteUrl),
      ...own,
    ];
  }

  /**
   * What everyone may know an item as. These words reach whoever publishes, Claude included, so
   * something that isn't live, or is only for members, isn't named.
   */
  private readonly liveName: NameOf = (type, id) => {
    const row = this.db
      .prepare(
        "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.audience = 'everyone' AND d.deleted_at IS NULL",
      )
      .get(id, type) as { data: string } | undefined;
    return row && oneLine(textOf((JSON.parse(row.data) as Data)[this.titleOf(type)]), 80);
  };

  /** Only for checking a rule; what's in it is never shown. */
  private readonly liveData = (type: string, id: string): Data | undefined => {
    const row = this.db
      .prepare(
        "SELECT v.data FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.id = ? AND d.type = ? AND d.deleted_at IS NULL",
      )
      .get(id, type) as { data: string } | undefined;
    return row && (JSON.parse(row.data) as Data);
  };

  private ruleIdeas: () => { plugin: string; name: string; rule: OwnRule }[] = () => [];

  /** The plugin host says which rules the plugins that are on would like. */
  setRuleIdeas(ideas: () => { plugin: string; name: string; rule: OwnRule }[]): void {
    this.ruleIdeas = ideas;
  }

  private savedRules(): (SavedRule & { origin: string | null })[] {
    const rows = this.db
      .prepare("SELECT id, rule, is_on, origin, waiting FROM own_rules ORDER BY rowid")
      .all() as {
      id: string;
      rule: string;
      is_on: number;
      origin: string | null;
      waiting: number;
    }[];
    return rows.map((row) => {
      const rule = JSON.parse(row.rule) as OwnRule;
      return {
        ...rule,
        id: row.id,
        on: row.is_on === 1,
        waiting: row.waiting === 1,
        origin: row.origin,
        from: row.origin?.startsWith("plugin:") ? (row.origin.split(":")[1] ?? null) : row.origin,
        // A rule about something that's gone could never be met, so it counts for nothing and says so.
        broken: ownRuleProblem(rule, this.types, this.roleTypes()),
      };
    });
  }

  /**
   * The rules people on this site put together, and what's suggested to them (D-114, D-115). What a
   * plugin would like isn't stored until it's decided, so it goes when the plugin does.
   */
  ownRules(p: Principal): SavedRule[] {
    this.requireRules(p);
    const saved = this.savedRules();
    const allowed = this.roleTypes();
    const ideas = this.ruleIdeas().flatMap(({ plugin, name, rule }): SavedRule[] => {
      const id = `plugin:${plugin}:${name}`;
      // One about content this site doesn't have is of no use here.
      if (saved.some((r) => r.origin === id) || ownRuleProblem(rule, this.types, allowed, true))
        return [];
      return [
        {
          ...cleanRule(rule),
          id,
          on: false,
          waiting: true,
          from: plugin,
          broken: ownRuleProblem(rule, this.types, allowed),
        },
      ];
    });
    return [...saved.map(({ origin: _, ...r }) => r), ...ideas];
  }

  private ownRule(p: Principal, id: string): SavedRule {
    const rule = this.ownRules(p).find((r) => r.id === id);
    if (!rule) throw new ContentFlurryError("CF-DOC001", { what: "rule", id });
    return rule;
  }

  private putRule(
    rule: OwnRule,
    id: string | undefined,
    state: { on: boolean; waiting?: boolean; origin?: string | null },
  ): string {
    const idea = id?.startsWith("plugin:") ? id : null;
    const key = id && !idea ? id : uuidv7();
    this.db
      .prepare(
        `INSERT INTO own_rules (id, rule, is_on, waiting, origin) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET rule = excluded.rule, is_on = excluded.is_on, waiting = excluded.waiting`,
      )
      .run(
        key,
        JSON.stringify(cleanRule(rule)),
        state.on ? 1 : 0,
        state.waiting ? 1 : 0,
        idea ?? state.origin ?? null,
      );
    return key;
  }

  /** Save a rule, new, changed or suggested, and turn it on. */
  saveOwnRule(p: Principal, rule: OwnRule, id?: string): string {
    this.requireRules(p);
    if (id) this.ownRule(p, id);
    const reason =
      ownRuleProblem(rule, this.types, this.roleTypes()) ??
      (!id && this.savedRules().length >= 100 ? "a site can have 100 of these" : null);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    let key = "";
    this.tx(() => {
      key = this.putRule(rule, id, { on: true });
      this.audit(
        p,
        "own-rule.save",
        `type:${rule.type}`,
        `${id ? "Changed" : "Made"} a rule for publishing every ${rule.type}`,
      );
    });
    return key;
  }

  /** Turn a rule on or off, or delete it. Turning a suggestion off turns it down. */
  setOwnRule(p: Principal, id: string, to: "on" | "off" | "deleted"): void {
    const rule = this.ownRule(p, id);
    if (to === "on" && rule.broken)
      throw new ContentFlurryError("CF-DOC013", { reason: rule.broken });
    this.tx(() => {
      if (to === "deleted") this.db.prepare("DELETE FROM own_rules WHERE id = ?").run(id);
      else this.putRule(rule, id, { on: to === "on" });
      this.audit(
        p,
        "own-rule.set",
        `type:${rule.type}`,
        `${to === "deleted" ? "Deleted" : `Turned ${to}`} a rule for publishing every ${rule.type}`,
      );
    });
  }

  /**
   * An agent suggests a rule. It counts for nothing until someone who manages the site turns it on.
   * The answer is the rule in our words, so the agent can check it says what was meant.
   */
  suggestOwnRule(
    p: Principal,
    rule: OwnRule,
  ): { id: string; says: string; state: "waiting" | "on" | "off" } {
    const reason = ownRuleProblem(rule, this.types, this.roleTypes(), true);
    if (reason) throw new ContentFlurryError("CF-DOC013", { reason });
    this.require(p, `content:write:${rule.type}`, `suggest a rule for every ${rule.type}`);
    const clean = cleanRule(rule);
    const says = ruleSentence(clean, { types: this.types, nameOf: this.liveName });
    const now = this.savedRules();
    const same = now.find((r) => JSON.stringify(cleanRule(r)) === JSON.stringify(clean));
    if (same)
      return { id: same.id, says, state: same.waiting ? "waiting" : same.on ? "on" : "off" };
    if (now.filter((r) => r.waiting).length >= 20 || now.length >= 100)
      throw new ContentFlurryError("CF-DOC013", {
        reason: "there are too many already. Ask the owner to decide about those first",
      });
    let id = "";
    this.tx(() => {
      id = this.putRule(clean, undefined, { on: false, waiting: true, origin: "agent" });
      this.audit(
        p,
        "own-rule.suggest",
        `type:${rule.type}`,
        `Suggested a rule for publishing every ${rule.type}`,
      );
    });
    return { id, says, state: "waiting" };
  }

  // ---------- plugins that check before publishing (D-111, D-113) ----------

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
    if (!this.typeDef(row.type).route || this.privateTypes.has(row.type)) return [];
    return this.publishCheck(
      { id: row.id, type: row.type, path, live: Boolean(row.published_version_id), data },
      ahead,
    );
  }

  /** What plugins would say if this draft were published now. */
  publishWarnings(p: Principal, id: string): PublishVerdict[] {
    const row = this.row(id);
    this.require(p, `content:readDrafts:${row.type}`, `see drafts of this ${row.type}`, row);
    if (!row.draft_version_id) return [];
    return this.askPlugins(row, this.versionData(row.draft_version_id), null, true).filter(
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
    this.tellOwner("problem", {
      subject: `“${title}” went live on schedule with a warning`,
      text: `${said} It's on your site now.`,
      path: `/admin/edit/${id}`,
    });
  }

  protected checkFailed(plugin: string, problem: string): void {
    const first = !this.db
      .prepare("SELECT 1 FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL")
      .get(plugin);
    this.queueJob(
      { plugin, kind: "check", name: "publish", data: {}, depth: 0 },
      problem.slice(0, 500),
    );
    if (first)
      this.tellOwner("problem", {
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
    const rows = this.db
      .prepare(
        `SELECT d.id, a.summary FROM audit_log a JOIN documents d ON d.id = a.target
         WHERE a.at >= d.updated_at AND d.deleted_at IS NULL
           AND ((a.action = 'content.schedule.skip' AND a.at > ? AND d.draft_version_id IS NOT NULL)
             OR (a.action = 'content.schedule.warned' AND a.at > ? AND d.draft_version_id IS NULL AND d.published_version_id IS NOT NULL))
           AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.document_id = d.id)
         GROUP BY d.id HAVING a.rowid = max(a.rowid) ORDER BY a.rowid DESC LIMIT 20`,
      )
      .all(since, week) as { id: string; summary: string }[];
    return rows.flatMap(({ id, summary }) => {
      const row = this.row(id);
      if (!this.holds(p, `content:readDrafts:${row.type}`, row)) return [];
      const live = !row.draft_version_id;
      const data = this.versionData((row.draft_version_id ?? row.published_version_id) as string);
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
