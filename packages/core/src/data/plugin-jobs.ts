import type { Unmet } from "../checks/rules.ts";
import { fromZoned, toZoned } from "../content/time-zones.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";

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
