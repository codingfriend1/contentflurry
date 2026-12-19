/** What a service is asked, as it comes out of a sandbox. Nothing in it is known to be what it should be. */
export type Ask = Record<string, unknown>;

export const isRecord = (v: unknown): v is Ask =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A whole number between these, or the usual one when something else was sent. */
export const whole = (
  n: unknown,
  usual: number,
  least: number,
  most = Number.MAX_SAFE_INTEGER,
): number => (Number.isInteger(n) ? Math.min(Math.max(n as number, least), most) : usual);
