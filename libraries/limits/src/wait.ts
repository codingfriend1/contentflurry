/**
 * How long until something may be done again, in milliseconds, or null when it may be now. `times` are
 * when it was done, as ISO dates, for an app that keeps those itself instead of counting in a `Limit`.
 */
export function waitFor(
  { most, minutes }: { most: number; minutes: number },
  times: readonly string[],
  now: string,
): number | null {
  const long = minutes * 60_000;
  const recent = times
    .map((at) => Date.parse(at))
    .filter((at) => at > Date.parse(now) - long)
    .sort((a, b) => b - a);
  // It may again when the oldest of the last `most` is long enough ago.
  const first = recent[most - 1];
  return first === undefined ? null : first + long - Date.parse(now);
}
