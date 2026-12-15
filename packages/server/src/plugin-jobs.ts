import { type Broker, errorFields, type Logger } from "@contentflurry/core";
import type { PluginHost } from "@contentflurry/plugins";

const everyMs = 5_000;
/** A sandbox runs on the site's own thread, so visitors get a turn between two jobs. */
const restMs = 50;

export interface PluginJobs {
  /** Do everything that's due, one at a time. */
  run(): Promise<void>;
  stop(): void;
}

/** Runs what plugins do by themselves: reactions to what happened, and schedules (D-109). */
export function startPluginJobs(options: {
  broker: Broker;
  plugins: PluginHost;
  log: Logger;
}): PluginJobs {
  const { broker, plugins, log } = options;
  let stopped = false;
  let running: Promise<void> | null = null;

  const work = async () => {
    const active = () => plugins.active().map((x) => x.info);
    broker.runPluginSchedules(
      active().flatMap((info) =>
        Object.entries(info.schedules).map(([name, { run: _, ...schedule }]) => ({
          plugin: info.name,
          name,
          schedule,
        })),
      ),
    );
    while (!stopped) {
      // Asked each time, since one can be turned off meanwhile.
      const job = broker.takePluginJob(active().map((info) => info.name));
      if (!job) return;
      const problem = await plugins.runJob(job);
      // The database may be closed by now. The job is taken again after the restart.
      if (stopped) return;
      if (broker.finishPluginJob(job.id, problem))
        log.warn("A plugin gave up on something", { plugin: job.plugin, job: job.name });
      await new Promise((rest) => setTimeout(rest, restMs));
    }
  };
  const run = () => {
    running ??= work()
      .catch((err: unknown) => log.error("Running plugins' jobs failed", errorFields(err)))
      .finally(() => {
        running = null;
      });
    return running;
  };
  const timer = setInterval(() => void run(), everyMs).unref();
  return {
    run,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
