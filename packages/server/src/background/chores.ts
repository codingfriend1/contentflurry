import { type Broker, errorFields, fillMediaSizes, type Logger } from "@contentflurry/core";
import type { Renderer } from "@contentflurry/render";
import type { Offsite } from "./offsite.ts";
import { hours, minutes, seconds, type Timers } from "./timers.ts";

/** What the site does by itself: publishing on schedule, tidying up and backups. */
export function startChores(site: {
  broker: Broker;
  renderer: Renderer;
  log: Logger;
  timers: Timers;
  /** Absent where backups aren't sent anywhere. */
  offsite: Offsite | undefined;
  backups: boolean;
}): void {
  const { broker, renderer, log, timers, offsite } = site;
  // The first time at once, for what came due while the site was off.
  timers.every(
    30 * seconds,
    "Publishing on schedule",
    () => {
      // With pages kept elsewhere, nobody may ask for one, which is when this is noticed otherwise.
      if (broker.cdn.isOn()) renderer.kept.checkOutside();
      for (const r of broker.schedule.publishDue()) {
        if (r.published) log.info("Published on schedule", { id: r.id });
        else if (r.error)
          log.error("Didn't publish on schedule", { id: r.id, ...errorFields(r.error) });
        else log.warn("Didn't publish on schedule", { id: r.id, reason: r.reason });
      }
    },
    { after: 0 },
  );
  timers.every(10 * minutes, "Working out what's read most", () => broker.insights.rank(), {
    after: 0,
  });
  // Personal data past its stated lifetime (see the Privacy page) goes before the backup is taken,
  // and whether or not backups are on or work.
  timers.every(
    1 * hours,
    "Removing what's old",
    () => {
      const removed = {
        activity: broker.activity.prune(),
        "sign-ins and links": broker.pruneSignIns(),
        trash: broker.trash.prune(),
        "messages and jobs": broker.tidyQueues(),
        "plugins' requests": broker.pluginCalls.prune(),
        views: broker.views.prune(),
        "things kept for visitors": broker.remembered.prune(),
        "places in groups that ended": broker.groups.prune(),
        "people plugins kept": broker.users.prune(),
        "items about people": broker.records.prune(),
        "subscribers who never confirmed": broker.subscribers.prune(),
      };
      for (const [what, count] of Object.entries(removed))
        if (count) log.info(`Removed old ${what}`, { count });
    },
    { after: 0 },
  );
  if (site.backups)
    timers.every(
      1 * hours,
      "The daily backup",
      () => {
        const b = broker.backups.createDue();
        if (b) log.info("Backed up the site", { backup: b.name });
      },
      { after: 0 },
    );
  // Also when no backup was due: the last one may not have arrived yet. A little later, so a command
  // that only opens the site for a moment doesn't send anything.
  if (offsite)
    timers.every(1 * hours, "Sending backups", async () => void (await offsite.send()), {
      after: 10 * seconds,
    });
}

/** Smaller copies of images that don't have them yet (older uploads and imports), in the background. */
export function fillSizes(broker: Broker, log: Logger, closing: AbortSignal): void {
  void fillMediaSizes(broker, closing)
    .then((count) => {
      if (count) log.info("Made smaller copies of images", { count });
    })
    .catch((err: unknown) =>
      log.error("Couldn't make smaller copies of images", {
        ...errorFields(err),
      }),
    );
}
