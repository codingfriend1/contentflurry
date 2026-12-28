import { AsyncLocalStorage } from "node:async_hooks";
import { toZoned } from "@contentflurry/time-zones";

// The site's time zone for the request being answered; none until the owner chooses one.
export const siteZone = new AsyncLocalStorage<string | undefined>();
export const clockZone = () =>
  siteZone.getStore() ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
export const when = (iso: string) => toZoned(iso, siteZone.getStore() ?? "UTC").replace("T", " ");
// "Today 4:45 PM", "Aug 10", or "Aug 10, 2025" for older years.
export const shortDate = (iso: string, today = new Date()) => {
  const d = new Date(iso);
  const timeZone = clockZone();
  const [day, now] = [localDay(iso), localDay(today.toISOString())];
  if (day === now)
    return `Today ${d.toLocaleTimeString("en", { timeZone, hour: "numeric", minute: "2-digit" })}`;
  return d.toLocaleDateString("en", {
    timeZone,
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === now.slice(0, 4) ? {} : { year: "numeric" }),
  });
};
// The day where the site is, as a date field wants it.
export const localDay = (iso: string) => toZoned(iso, clockZone()).slice(0, 10);
export const localTime = (iso: string) =>
  new Date(iso).toLocaleString("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: clockZone(),
  });
