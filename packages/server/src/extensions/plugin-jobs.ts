import type { Broker, Logger } from "@contentflurry/core";
import type { PluginHost } from "@contentflurry/plugins";
import { seconds, type Timers } from "../background/timers.ts";

/** A sandbox runs on the site's own thread, so visitors get a turn between two jobs. */
const restMs = 50;

/**
 * Runs what plugins do by themselves: reactions to what happened, and schedules (D-109). Gives a way to
 * do everything that's due now, one at a time.
 */
export function startPluginJobs(options: {
  broker: Broker;
  plugins: PluginHost;
  log: Logger;
  timers: Timers;
}): () => Promise<void> {
  const { broker, plugins, log, timers } = options;
  return timers.every(5 * seconds, "Running plugins' jobs", async () => {
    const active = () => plugins.active().map((x) => x.info);
    broker.pluginJobs.runSchedules(
      active().flatMap((info) =>
        Object.entries(info.schedules).map(([name, { run: _, ...schedule }]) => ({
          plugin: info.name,
          name,
          schedule,
        })),
      ),
    );
    while (!timers.ending.aborted) {
      // Asked each time, since one can be turned off meanwhile.
      const job = broker.pluginJobs.take(active().map((info) => info.name));
      if (!job) return;
      const problem = await plugins.jobs.run(job);
      // The database may be closed by now. The job is taken again after the restart.
      if (timers.closing.aborted) return;
      if (broker.pluginJobs.finish(job.id, problem))
        log.warn("A plugin gave up on something", { plugin: job.plugin, job: job.name });
      await new Promise((rest) => setTimeout(rest, restMs));
    }
  });
}
