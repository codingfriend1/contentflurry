import type { Principal } from "../access/principal.ts";
import { fromZoned, toZoned } from "../content/time-zones.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Unmet } from "../proofreading/rules.ts";
import { oneLine } from "./mail.ts";
import type { BrokerHost } from "./members.ts";
import type { OwnerMailQueue } from "./owner-mail.ts";

/**
 * What plugins do by themselves: react to something that happened on the site, or run at a set time
 * (D-109). Each waits in a queue, saved together with the change that caused it.
 */

/** Events about content are asked for by type, such as `content.published:posts`, or `:*` for every type. */
export const pluginEvents = {
  "content.published": { typed: true, words: "go live" },
  "content.updated": { typed: true, words: "change while they're live" },
  "content.unpublished": { typed: true, words: "are unpublished" },
  "content.trashed": { typed: true, words: "move to the trash" },
  "media.added": { typed: false, words: "When an image is added" },
} as const;

export type PluginEventName = keyof typeof pluginEvents;

export const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/** When a plugin runs by itself. Times are the site's own, 24-hour, such as `08:00`. */
export type PluginSchedule =
  | { every: "hour" }
  | { every: "day"; at: string }
  | { every: "week"; on: (typeof weekdays)[number]; at: string };

/** Something for a plugin to do now. */
export interface PluginJob {
  id: string;
  plugin: string;
  /** `check`: a check before publishing that didn't run. It's only listed, never run again. `notes`:
   * get what notes in the text of pages need. */
  kind: "event" | "schedule" | "check" | "notes";
  /** The event, or the plugin's name for the schedule. */
  name: string;
  at: string;
  data: Record<string, unknown>;
  /** How many plugins set each other off before this. */
  depth: number;
}

/** What a plugin checks before it's published (D-113). */
export interface PublishItem {
  id: string;
  type: string;
  path: string | null;
  /** Whether an earlier version is on the site now. */
  live: boolean;
  data: Record<string, unknown>;
}

/** What one plugin said: what's wrong, none when it's fine, or why its check didn't run. */
export interface PublishVerdict {
  plugin: string;
  reasons: string[];
  failed?: string;
}

/** A rule isn't met, or there's a warning a person should read first. The draft is kept. */
export class PublishStopped extends ContentFlurryError {
  readonly id: string;
  readonly title: string;
  /** What the site's own rules ask for. */
  readonly unmet: readonly Unmet[];
  /** What plugins say. They can only warn. */
  readonly verdicts: readonly PublishVerdict[];
  /** Nobody can publish past a rule that stops, only turn it off. A warning can be read and passed. */
  readonly final: boolean;
  constructor(
    id: string,
    title: string,
    unmet: readonly Unmet[],
    verdicts: readonly PublishVerdict[] = [],
  ) {
    const final = unmet.some((u) => u.level === "stop");
    super(final ? "CF-DOC012" : "CF-PLG014", { title, reasons: allSaid(unmet, verdicts) });
    this.id = id;
    this.title = title;
    this.unmet = unmet;
    this.verdicts = verdicts;
    this.final = final;
  }
}

/** Everything that isn't right, in one line. */
export const allSaid = (unmet: readonly Unmet[], verdicts: readonly PublishVerdict[]) =>
  [
    ...unmet.map((u) => u.fix),
    ...verdicts.map((s) => `The ${s.plugin} plugin says: ${s.reasons.join(" ")}`),
  ].join(" ");

/** What a plugin gave up on. */
export interface PluginProblem {
  plugin: string;
  count: number;
  last: string;
  problem: string;
}

/** Seconds to wait after each failed try: four tries over about half an hour. */
export const jobRetries = [60, 5 * 60, 30 * 60] as const;
/** A change made by a plugin can set off another, and so on, this many times. */
export const maxChain = 5;

/** Things a plugin gets for notes in one go: one request each, when that's what it takes. */
export const notesAtOnce = 10;

/** Days what a plugin gave up on stays listed. */
export const keepJobDays = 30;

/** Requests a plugin can make in an hour, and the days they stay listed (D-117). */
export const maxPluginCalls = 500;
export const keepCallDays = 7;

/** A request a plugin made. Its path isn't kept, since it could have someone's details in it. */
export interface PluginCall {
  service: string;
  host: string;
  method: string;
  at: string;
  /** What the service answered, or why there was no answer. Neither while it's going. */
  status: number | null;
  problem: string | null;
  took: number | null;
}

const dayMs = 86_400_000;

/** The first time after `after` that a schedule comes round, by the clock in `zone`. */
export function nextRun(schedule: PluginSchedule, after: string, zone: string): string {
  const from = Date.parse(after);
  if (schedule.every === "hour")
    return new Date((Math.floor(from / 3_600_000) + 1) * 3_600_000).toISOString();
  const today = Date.parse(`${toZoned(after, zone).slice(0, 10)}T00:00Z`);
  for (let day = 0; day <= 8; day++) {
    const date = new Date(today + day * dayMs);
    if (schedule.every === "week" && weekdays[date.getUTCDay()] !== schedule.on) continue;
    const at = fromZoned(`${date.toISOString().slice(0, 10)}T${schedule.at}`, zone);
    if (at.getTime() > from) return at.toISOString();
  }
  throw new Error("A schedule has no next time.");
}

interface JobHost extends BrokerHost {
  ownerMail: OwnerMailQueue;
  /** The time zone schedules go by. */
  zone(): string;
}

/** What plugins have to do, and what they gave up on. */
export class PluginJobs {
  private hearing: (event: string, type: string | null) => string[] = () => [];
  private cause: { plugin: string; depth: number } | null = null;
  private readonly host: JobHost;

  constructor(host: JobHost) {
    this.host = host;
  }

  /** The plugin host says which plugins are on and approved to hear about something. */
  listen(hearing: (event: string, type: string | null) => string[]): void {
    this.hearing = hearing;
  }

  /** Whatever `run` changes is the work of `plugin`, `depth` steps into a chain of plugins. */
  causedBy<T>(plugin: string, depth: number, run: () => T): T {
    const before = this.cause;
    this.cause = { plugin, depth };
    try {
      return run();
    } finally {
      this.cause = before;
    }
  }

  /** Inside the transaction that makes the change, like `notify`. A plugin isn't told of its own changes. */
  tell(event: string, type: string | null, data: Record<string, unknown>): void {
    if (Object.hasOwn(pluginEvents, event)) this.tellHearing(event, type, data);
  }

  /** A plugin tells the others something. Its name goes in front, so none can speak for another. */
  say(p: Principal, event: string, data: Record<string, unknown>): void {
    if (p.kind !== "plugin")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "send a plugin's event",
        permission: "to be a plugin",
      });
    this.host.tx(() => this.tellHearing(`${p.name}:${event}`, null, data));
  }

  private tellHearing(event: string, type: string | null, data: Record<string, unknown>): void {
    const depth = this.cause ? this.cause.depth + 1 : 0;
    for (const plugin of this.hearing(event, type)) {
      if (plugin === this.cause?.plugin) continue;
      const looping = depth > maxChain;
      this.add(
        { plugin, kind: "event", name: event, data, depth },
        looping ? "Plugins kept setting each other off, so your site stopped them" : null,
      );
    }
  }

  add(
    job: Pick<PluginJob, "plugin" | "kind" | "name" | "data" | "depth">,
    problem: string | null = null,
  ): void {
    this.host.db.pluginJobs.wait(this.host.now(), {
      ...job,
      ...(problem ? { problem, nextAt: null } : {}),
    });
  }

  /**
   * Have a plugin get what it lacks for notes in the text of a page (D-179), such as a chapter. What
   * it's getting already isn't asked for again, nor what it gave up on until the owner tries again.
   */
  prepareNotes(plugin: Principal, missing: readonly string[]): void {
    if (plugin.kind !== "plugin" || !missing.length) return;
    this.host.tx(() => {
      const asked = new Set(
        this.host.db.pluginJobs
          .find({ plugin: plugin.name, kind: "notes" })
          .all()
          .flatMap((job) => (job.data as { missing: string[] }).missing),
      );
      const wanted = [...new Set(missing)].filter((it) => !asked.has(it));
      for (let i = 0; i < wanted.length; i += notesAtOnce)
        this.add({
          plugin: plugin.name,
          kind: "notes",
          name: "notes",
          data: { missing: wanted.slice(i, i + notesAtOnce) },
          depth: 0,
        });
    });
  }

  /**
   * Queue what's due of the schedules of plugins that are on. One that came round while the site or
   * the plugin was off: the site catches up once, a plugin that was off doesn't.
   */
  runSchedules(
    wanted: readonly { plugin: string; name: string; schedule: PluginSchedule }[],
  ): void {
    const known = this.host.db.pluginSchedules.all();
    if (!wanted.length && !known.length) return;
    const zone = this.host.zone();
    const now = this.host.now();
    const left = new Map(known.map((k) => [`${k.plugin} ${k.name}`, k]));
    for (const { plugin, name, schedule } of wanted) {
      const rule = JSON.stringify([schedule, zone]);
      const before = left.get(`${plugin} ${name}`);
      left.delete(`${plugin} ${name}`);
      const due = before?.rule === rule && before.nextAt <= now;
      if (before?.rule === rule && !due) continue;
      this.host.tx(() => {
        // Another program running the same site may have got here first.
        if (
          due &&
          !this.host.db.pluginSchedules.find({ plugin, name, nextAt: before.nextAt }).any()
        )
          return;
        this.host.db.pluginSchedules.put({
          plugin,
          name,
          rule,
          nextAt: nextRun(schedule, now, zone),
        });
        // One that's still waiting or being tried again does for this time too.
        if (
          due &&
          !this.host.db.pluginJobs
            .find({ plugin, kind: "schedule", name, nextAt: { $exists: true } })
            .any()
        )
          this.add({ plugin, kind: "schedule", name, data: {}, depth: 0 });
      });
    }
    for (const gone of left.values())
      this.host.db.pluginSchedules.find({ plugin: gone.plugin, name: gone.name }).remove();
  }

  /** When each schedule of a plugin comes round next. */
  nextRuns(p: Principal, plugin: string): { name: string; at: string }[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.host.db.ask<{ name: string; at: string }>(
      "SELECT name, next_at AS at FROM plugin_schedules WHERE plugin = ? ORDER BY next_at",
      plugin,
    );
  }

  /** Take the next job of one of these plugins. One that brings the whole site down isn't tried forever. */
  take(plugins: readonly string[]): PluginJob | null {
    for (;;) {
      const job = this.host.db.pluginJobs.take(this.host.now(), { plugin: { $in: plugins } });
      if (!job || job.tries <= jobRetries.length + 1) return job as PluginJob | null;
      this.finish(job.id, "The site stopped while it was running");
    }
  }

  /** Note how a job went. One that failed is tried again later, until it's given up on. Returns whether it was. */
  finish(id: string, problem: string | null): boolean {
    const { pluginJobs } = this.host.db;
    const job = pluginJobs.find({ id }).first();
    if (!job) return false;
    if (problem === null) {
      pluginJobs.done(this.host.now(), id);
      return false;
    }
    return this.host.tx(() => {
      const first = !pluginJobs.stuck({ plugin: job.plugin }).any();
      if (pluginJobs.failed(this.host.now(), id, problem)) return false;
      if (first)
        this.host.ownerMail.tell("problem", {
          subject: `The ${oneLine(job.plugin, 60)} plugin couldn't finish something`,
          text: "It tried four times. The rest of your site is fine. Open Plugins to see what went wrong, and to try again.",
          path: "/admin/plugins",
        });
      return true;
    });
  }

  /** What plugins gave up on, for each plugin. */
  problems(p: Principal): PluginProblem[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    // SQLite takes `problem` from the row with the highest `at`.
    return this.host.db.ask<PluginProblem>(
      "SELECT plugin, count(*) AS count, max(at) AS last, problem FROM plugin_jobs WHERE next_at IS NULL GROUP BY plugin ORDER BY plugin",
    );
  }

  /** Try what a plugin gave up on once more. */
  retry(p: Principal, plugin: string): void {
    this.settle(p, plugin, "Tried again", () => {
      const { pluginJobs } = this.host.db;
      // A check belongs to the moment something was published, so there's nothing to try again.
      const checks = pluginJobs.find({ plugin, kind: "check" }).remove();
      // A chain of plugins that set each other off starts from the beginning.
      pluginJobs.stuck({ plugin }).set({ depth: 0 });
      return checks + pluginJobs.again(this.host.now(), { plugin, nextAt: { $exists: false } });
    });
  }

  /** Forget about what a plugin gave up on. */
  dismiss(p: Principal, plugin: string): void {
    this.settle(p, plugin, "Dismissed", () => this.host.db.pluginJobs.stuck({ plugin }).remove());
  }

  private settle(p: Principal, plugin: string, did: string, run: () => number): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "manage plugins" });
    this.host.change(() => {
      if (run())
        this.host.audit(
          p,
          "plugin.retry",
          `plugin:${plugin}`,
          `${did} what plugin ${plugin} couldn't finish`,
        );
    });
  }
}
