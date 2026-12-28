import type { Broker, LeftOut } from "@contentflurry/core";
import { Limit } from "@contentflurry/limits";
import type { Renderer } from "@contentflurry/render";
import { isRobot, readReport, visitDevice, visitFrom } from "@contentflurry/visits";
import { type Context, Hono } from "hono";
import { visitorOf } from "../middleware/visitors.ts";

/**
 * Counting how often pages are read (D-176), only while the owner wants it. What a browser says about
 * itself and where it came from becomes a few words here, and goes no further. The answer is always the
 * same, so nobody learns whether they were counted.
 */
export function readingCounts(options: {
  broker: Broker;
  renderer: Renderer;
  isMember: (c: Context) => false | readonly string[];
  /** Someone signed in to the admin, who doesn't count as a reader. */
  isTeam: (c: Context) => boolean;
}): Hono {
  const app = new Hono();
  const { broker, renderer } = options;
  // By address, in memory only. Many people can share one, such as at a school or on a phone network.
  const reports = new Limit({ most: 300, minutes: 60 });
  const openings = new Limit({ most: 10, minutes: 60 });

  app.post("/_read", async (c) => {
    const done = c.body(null, 204);
    const host = c.req.header("host") ?? "";
    const origin = c.req.header("origin") ?? "";
    if (!broker.views.since() || !URL.canParse(origin) || new URL(origin).host !== host)
      return done;
    if (c.req.header("sec-gpc") === "1" || c.req.header("dnt") === "1" || options.isTeam(c))
      return done;
    const visitor = visitorOf(c);
    if (reports.full(visitor)) return done;
    reports.add(visitor);
    const said = readReport(await c.req.json().catch(() => null));
    if (!said) return done;
    const { id, path, seconds, depth } = said;
    const { views } = broker;

    if (views.knows(id, path)) {
      views.add({ ...blank, id, path, seconds, depth });
      return done;
    }
    const member = options.isMember(c);
    /** Only what's really a page here, so nobody can fill the list with words of their own. */
    const isPage = async (at: string) =>
      (await renderer.render(at, undefined, member)).status === 200;
    if (!(await isPage(path))) return done;
    const browser = c.req.header("user-agent") ?? "";
    const opening = `${visitor} ${path}`;
    const leftOut: LeftOut | null =
      said.robot || isRobot(browser) ? "robot" : openings.full(opening) ? "many" : null;
    if (leftOut) {
      views.leaveOut(path, leftOut);
      return done;
    }
    openings.add(opening);
    const { cameFrom, ...came } = visitFrom(said.referrer, said.search, host);
    views.add({
      id,
      path,
      documentId: renderer.pages.at(path, member)?.id ?? null,
      seconds,
      depth,
      ...came,
      cameFrom: cameFrom && (cameFrom === "/search" || (await isPage(cameFrom))) ? cameFrom : "",
      device: visitDevice(browser, said.touch),
    });
    return done;
  });
  return app;
}

/** For more about a view that's counted already: the rest of it stays as it was. */
const blank = {
  documentId: null,
  source: "direct",
  site: "",
  campaign: "",
  cameFrom: "",
  device: "computer",
} as const;
