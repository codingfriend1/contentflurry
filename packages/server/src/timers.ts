import { errorFields, type Logger } from "@contentflurry/core";
import { startTimers as start, type Timers } from "@contentflurry/jobs";

export { hours, minutes, seconds, type Timers } from "@contentflurry/jobs";

/** The site's timers, which log what fails and keep going. */
export const startTimers = (log: Logger): Timers =>
  start({ failed: (name, err) => log.error(`${name} failed`, errorFields(err)) });
