import { describe, expect, it } from "vitest";
import { Counter, visitorAddress } from "../src/index.ts";

describe("where a request came from", () => {
  it("believes the proxy in front of the site, not what a visitor made up", () => {
    // nginx adds the real address after what the visitor sent.
    expect(visitorAddress("198.51.100.1, 203.0.113.9", "127.0.0.1")).toBe("203.0.113.9");
    expect(visitorAddress("203.0.113.9, 10.0.0.4", "10.0.0.5")).toBe("203.0.113.9");
    // Nobody in between, so the header is only a claim.
    expect(visitorAddress("198.51.100.1", "203.0.113.9")).toBe("203.0.113.9");
    expect(visitorAddress("198.51.100.1, rubbish", "127.0.0.1")).toBe("local");
  });

  it("passes over a delivery network when it's told there is one", () => {
    const chain = "198.51.100.1, 203.0.113.9, 192.0.2.7";
    expect(visitorAddress(chain, "127.0.0.1")).toBe("192.0.2.7");
    expect(visitorAddress(chain, "127.0.0.1", 1)).toBe("203.0.113.9");
    expect(visitorAddress("203.0.113.9", "192.0.2.7", 1)).toBe("203.0.113.9");
    expect(visitorAddress("203.0.113.9", "127.0.0.1", 3)).toBe("203.0.113.9");
  });

  it("is local without anyone from outside", () => {
    expect(visitorAddress(undefined, "127.0.0.1")).toBe("local");
    expect(visitorAddress(undefined, undefined)).toBe("local");
    expect(visitorAddress(undefined, "::ffff:127.0.0.1")).toBe("local");
  });

  it("counts a whole IPv6 network as one visitor", () => {
    expect(visitorAddress("2607:f8b0:4005:80a::1", "::1")).toBe("2607:f8b0:4005:80a::");
    expect(visitorAddress("[2607:f8b0:4005:80a:9:9:9:9]:443", "::1")).toBe("2607:f8b0:4005:80a::");
    expect(visitorAddress("2607:F8B0::7", undefined)).toBe("2607:f8b0:0:0::");
  });
});

it("counts within a time, and forgets the quietest name when there are too many", () => {
  const c = new Counter(2, 1000);
  c.add("a", 0);
  c.add("a", 500);
  expect(c.full("a", 900)).toBe(true);
  expect(c.full("a", 1000)).toBe(false);
  for (let i = 0; i < 10_000; i++) c.add(`n${i}`, 900);
  expect(c.full("a", 900)).toBe(false);
  c.add("n9999", 901);
  expect(c.full("n9999", 901)).toBe(true);
});
