// Dates are stored in UTC. The site's time zone decides which day a post was published on, and what
// the owner means by 9 o'clock.

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || !zone) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Every zone to choose from, as `[name, how far ahead of UTC in minutes at `at`]`. */
export function timeZones(at = Date.now()): [string, number][] {
  return ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")].map((z) => [
    z,
    zoneOffset(z, at),
  ]);
}

/** Minutes a zone is ahead of UTC at a moment. */
export function zoneOffset(zone: string, at: number): number {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(zone).formatToParts(at)) p[type] = Number(value);
  const wall = Date.UTC(
    p.year as number,
    (p.month as number) - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return Math.round((wall - Math.floor(at / 1000) * 1000) / 60_000);
}

/** A moment as the clock on the wall there: `2026-12-15T09:30`, the way a date box wants it. */
export function toZoned(iso: string, zone: string): string {
  const at = Date.parse(iso);
  return new Date(at + zoneOffset(zone, at) * 60_000).toISOString().slice(0, 16);
}

/** The moment a clock on the wall there shows `wall` (`2026-12-15T09:30`, seconds allowed). Invalid text gives an invalid date. */
export function fromZoned(wall: string, zone: string): Date {
  const at = Date.parse(`${wall}Z`);
  if (Number.isNaN(at)) return new Date(Number.NaN);
  // The offset is looked up twice, since the first guess can fall on the wrong side of a clock change.
  const guess = at - zoneOffset(zone, at) * 60_000;
  return new Date(at - zoneOffset(zone, guess) * 60_000);
}

const changes = new Map<string, [number, number][]>();

/**
 * When a zone's offset changed, from 1990 to two years from now, as `[moment, minutes ahead of UTC]`,
 * oldest first. Themes run where there is no time zone data, so they get this instead.
 */
export function zoneChanges(zone: string, now = Date.now()): [number, number][] {
  const key = `${zone} ${new Date(now).getUTCFullYear()}`;
  const known = changes.get(key);
  if (known) return known;
  const week = 7 * 86_400_000;
  const end = Date.UTC(new Date(now).getUTCFullYear() + 2, 0, 1);
  let from = Date.UTC(1990, 0, 1);
  let offset = zoneOffset(zone, from);
  const found: [number, number][] = [[0, offset]];
  for (; from < end; from += week) {
    const next = zoneOffset(zone, from + week);
    if (next === offset) continue;
    let [low, high] = [from, from + week];
    while (high - low > 60_000) {
      const middle = Math.floor((low + high) / 120_000) * 60_000;
      if (zoneOffset(zone, middle) === offset) low = middle;
      else high = middle;
    }
    found.push([high, next]);
    offset = next;
  }
  changes.set(key, found);
  return found;
}
