import { zoneOffset } from "@contentflurry/core";

// An export file doesn't say which time zone the site used, but each post has its time twice: as the
// site's clock showed it, and in UTC. The difference, summer and winter, gives the zone away.

/** A moment written twice, as WordPress does: `2026-12-15T21:30:00`. */
export type TwoClocks = { here: string; utc: string };

/**
 * Cities where the clock changes in summer, or isn't at whole hours, tried first: each is one people
 * know. Elsewhere hours from UTC say it all, and can't be told from a site that was set to those.
 */
const wellKnown = [
  "UTC",
  ..."New_York Chicago Denver Los_Angeles Anchorage Halifax St_Johns Santiago"
    .split(" ")
    .map((city) => `America/${city}`),
  ..."London Berlin Athens".split(" ").map((city) => `Europe/${city}`),
  ..."Kolkata Kathmandu Tehran".split(" ").map((city) => `Asia/${city}`),
  ..."Adelaide Sydney".split(" ").map((city) => `Australia/${city}`),
  "Pacific/Auckland",
];

/** A little over a year, so summer and winter are both in it. */
const recent = 400 * 86_400_000;

/**
 * The time zone whose clock fits nearly all of these, or `null`. Only the last year counts, since a
 * site's time zone can have been changed, and a few of its times can still be off.
 */
export function zoneFrom(times: readonly TwoClocks[]): string | null {
  const all = times
    .map(({ here, utc }) => {
      const at = Date.parse(`${utc}Z`);
      return { at, ahead: Math.round((Date.parse(`${here}Z`) - at) / 60_000) };
    })
    .filter(({ ahead }) => Number.isFinite(ahead))
    .sort((a, b) => b.at - a.at);
  // Not from the very newest, which can be scheduled for years from now.
  const since = (all[2]?.at ?? 0) - recent;
  const last = all.filter(({ at }) => at >= since);
  // One or two posts fit too many places.
  if (last.length < 3) return null;
  const step = Math.max(1, Math.floor(last.length / 60));
  const seen = last.filter((_, i) => i % step === 0);
  const mayMiss = Math.floor(seen.length / 10);
  const fits = (zone: string) => {
    let missed = 0;
    return seen.every(({ at, ahead }) => zoneOffset(zone, at) === ahead || ++missed <= mayMiss);
  };
  // One of the times in the middle, so it's none of the few that are off.
  const middle = seen.map(({ ahead }) => ahead).sort((a, b) => a - b)[seen.length >> 1] ?? 0;
  const hours = middle / 60;
  const fixed =
    hours && Number.isInteger(hours) && Math.abs(hours) <= 12
      ? [`Etc/GMT${hours < 0 ? "+" : "-"}${Math.abs(hours)}`]
      : [];
  return (
    [...wellKnown, ...fixed].find(fits) ?? Intl.supportedValuesOf("timeZone").find(fits) ?? null
  );
}
