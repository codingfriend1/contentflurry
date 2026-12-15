import { describe, expect, it } from "vitest";
import { fromZoned, isTimeZone, toZoned, zoneChanges, zoneOffset } from "../src/index.ts";

describe("time zones", () => {
  it("knows zones by name only", () => {
    expect(isTimeZone("America/Chicago")).toBe(true);
    for (const bad of ["", "Central", "America/Nowhere", null]) expect(isTimeZone(bad)).toBe(false);
  });

  it("goes between the clock on the wall and UTC, in summer and winter", () => {
    expect(toZoned("2026-12-15T15:30:00.000Z", "America/Chicago")).toBe("2026-12-15T09:30");
    expect(toZoned("2026-07-15T14:30:00.000Z", "America/Chicago")).toBe("2026-07-15T09:30");
    expect(fromZoned("2026-07-15T09:30", "America/Chicago").toISOString()).toBe(
      "2026-07-15T14:30:00.000Z",
    );
    expect(fromZoned("2026-12-15T09:30", "Asia/Kolkata").toISOString()).toBe(
      "2026-12-15T04:00:00.000Z",
    );
    expect(Number.isNaN(fromZoned("", "UTC").getTime())).toBe(true);
  });

  it("gets the hours around a clock change right", () => {
    // US clocks went back at 07:00 UTC on 1 November 2026, and forward at 08:00 UTC on 8 March.
    expect(fromZoned("2026-11-01T03:00", "America/Chicago").toISOString()).toBe(
      "2026-11-01T09:00:00.000Z",
    );
    expect(fromZoned("2026-03-08T04:00", "America/Chicago").toISOString()).toBe(
      "2026-03-08T09:00:00.000Z",
    );
  });

  it("lists every change, to the minute", () => {
    const changes = zoneChanges("America/Chicago", Date.UTC(2026, 11, 15));
    expect(changes).toContainEqual([Date.UTC(2026, 10, 1, 7), -360]);
    expect(changes).toContainEqual([Date.UTC(2026, 2, 8, 8), -300]);
    const zone = "Africa/Casablanca";
    const there = zoneChanges(zone, Date.UTC(2026, 11, 15));
    for (let at = Date.UTC(2015, 0, 1); at < Date.UTC(2027, 0, 1); at += 11 * 3_600_000)
      expect(there.findLast(([from]) => from <= at)?.[1]).toBe(zoneOffset(zone, at));
    expect(zoneChanges("UTC", Date.UTC(2026, 11, 15))).toEqual([[0, 0]]);
  });
});
