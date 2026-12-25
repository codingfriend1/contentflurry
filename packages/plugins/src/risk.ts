import { type Can, published } from "@contentflurry/core";
import { docAsk, type Kinds, ordersLive, permissionIn } from "./permissions.ts";

/**
 * How much harm a permission could do if the plugin had bad code in it. `high` is for what can't be
 * taken back: private things, or what visitors see, without the owner in between. `medium` is for
 * what's limited or can be undone. `low` is for what's public, or only the plugin's own.
 */
export type Risk = "low" | "medium" | "high";

/** One thing a plugin asks for, as the owner sees it. */
export interface PluginAsk {
  /** What's approved, as the site keeps it. */
  permission: string;
  words: string;
  risk: Risk;
  /** What could go wrong, in a sentence or two. */
  why: string;
}

type Judged = Pick<PluginAsk, "risk" | "why">;
const low = (why: string): Judged => ({ risk: "low", why });
const medium = (why: string): Judged => ({ risk: "medium", why });
const high = (why: string): Judged => ({ risk: "high", why });

const order: readonly Risk[] = ["high", "medium", "low"];

/** The worst first, so what matters is read before anyone gets tired of reading. */
export const worstFirst = <T extends { risk: Risk }>(asks: readonly T[]): T[] =>
  asks.toSorted((a, b) => order.indexOf(a.risk) - order.indexOf(b.risk));

/** A plugin is as risky as the worst thing it asks for. Many small things don't add up to a big one. */
export const riskOfAll = (asks: readonly { risk: Risk }[]): Risk =>
  order.find((level) => asks.some((a) => a.risk === level)) ?? "low";

const publicAlready = low("Anyone can already read this on your site.");
const ownOnly = low("It's only about the plugin's own things, and doesn't touch what you wrote.");

const people: Record<string, Judged> = {
  "people:read:members": high(
    "These are personal details of everyone who has an account. Bad code could show them on a page.",
  ),
  "people:read:subscribers": high(
    "These are the addresses of everyone on your list. Bad code could show them on a page.",
  ),
  "people:read:staff": medium(
    "Knowing who runs a site helps someone who wants to trick them. Bad code could show it on a page.",
  ),
  "people:create:subscribers": low("Nobody is added before they confirm it themselves."),
  "people:email:owner": low("Only you get these. The worst it can do is bother you."),
  "people:email:staff": medium(
    "Your team would trust an email from your own site, so bad code could trick them with one.",
  ),
  "people:email:members": high(
    "Members trust an email from your site, and a sent one can't be taken back. Bad code could send them spam or a trick.",
  ),
  "people:email:subscribers": medium(
    "The plugin can't choose the words, but a sent email can't be taken back.",
  ),
  "people:ban:members": medium("Bad code could lock out real members. You can let them back in."),
  "people:remove:members": high(
    "A deleted account is gone for good. Only a backup of the whole site has it.",
  ),
  "people:remove:subscribers": medium(
    "Bad code could empty your list, and people would have to sign up again.",
  ),
};

/** What a permission could do at its worst, and why, for someone who doesn't write code. */
export function riskOf(p: string, known?: Kinds): Judged {
  if (p === docAsk) return publicAlready;
  if (permissionIn(p)) return contentRisk(p, known);
  const person = people[p];
  if (person) return person;
  switch (p.split(":")[0]) {
    case "service":
      return serviceRisk(p, known);
    case "browser":
      return medium(
        "Bad code could show a false form to your visitors. It can't reach the page around it, or anyone's sign-in.",
      );
    case "redirects":
      return medium("Visitors trust where your site sends them. Check that you know this address.");
    case "emails":
      return medium(
        "These go out in your site's name. Bad code could send spam, and your mail provider may then block your account.",
      );
    case "groups":
      return medium("Bad code could let the wrong people open pages you keep for a group.");
    case "personal":
    case "kinds":
      return medium(
        "It holds personal details of the people who use it, so your privacy notice should say so.",
      );
    case "hooks":
      return JSON.parse(p.slice(p.indexOf(":", 6) + 1))[1]
        ? low("Only messages with the right signature get through.")
        : medium("Anyone can send false messages there. It's up to the plugin to check them.");
    case "media":
      return p === "media:read"
        ? medium("That includes pictures you haven't used on a live page yet.")
        : low("A new picture isn't on any page until someone puts it there.");
    case "readers":
      return low("These are only totals. Nobody can be recognized in them.");
    case "send":
      return low("Another plugin only hears it once you've approved that one too.");
    case "event":
      return low("It only says that something happened. It gives no right to read or change more.");
    case "schedule":
      return low("It says when the plugin works, and gives no right to do more.");
    case "check":
      return low("It only gives advice. You decide whether to publish.");
    case "pages":
    case "shown":
    case "insights":
    case "remembers":
      return ownOnly;
    default:
      // Whoever adds a new kind of permission has to say how risky it is.
      return high("ContentFlurry can't say what this does. Look at the plugin's code first.");
  }
}

function contentRisk(ask: string, known?: Kinds): Judged {
  const p = permissionIn(ask);
  if (!p) return publicAlready;
  const can = p.can as readonly Can[];
  const [table = ""] = p.tables;
  const own = p.whose === "own";
  if (p.fields?.length === 1 && p.fields[0] === published)
    return own
      ? medium("What it made itself can go live, or come off your site, without asking you.")
      : high("Your live site changes at once, without asking you.");
  if (can.includes("delete"))
    return own
      ? medium("Only what it made itself. You can bring it back from the trash for 30 days.")
      : high(
          "It comes off your live site at once, without asking you. You can bring it back from the trash for 30 days.",
        );
  if (ordersLive(p, known))
    return medium(
      p.fields?.length === 1 && p.fields[0] === "order"
        ? "The order on your live site changes at once, without asking you."
        : "The order on your live site can change at once. The rest waits until someone publishes it, so look at its drafts before you do.",
    );
  if (can.includes("create") || can.includes("write"))
    return known?.isPrivate(table)
      ? medium("There's no draft to check first, so a change counts at once.")
      : medium(
          "Nothing goes live until someone publishes it, so look at its drafts before you do.",
        );
  if (
    table !== "comments" &&
    (known?.isPrivate(table) || p.fields?.some((f) => known?.isSensitive(table, f)))
  )
    return high(
      "Visitors can't see this, and it may be about real people. Bad code could show it on a page.",
    );
  const live = p.if !== true && p.if.published === true;
  return live || table === "comments"
    ? publicAlready
    : medium("It sees what you haven't published yet. Bad code could show it too early.");
}

/** What it could send out decides how bad that is, since nothing that has left can be taken back. */
function serviceRisk(p: string, known?: Kinds): Judged {
  const [, , ...reads] = JSON.parse(p.slice(p.indexOf(":", 8) + 1)) as string[];
  const secret = (what: string) => {
    if (what === "people:read:members" || what === "people:read:subscribers") return true;
    const [, action, target = ""] = what.split(":");
    if (!what.startsWith("content:")) return false;
    return action === "readDrafts" || Boolean(target !== "*" && known?.isPrivate(target));
  };
  const harmless = (what: string) =>
    what === docAsk || what === "readers:read" || what === "votes" || /^content:read:/.test(what);
  if (reads.some(secret))
    return high(
      "It can see private things and also send them out of your site. What has left can't be taken back.",
    );
  if (!reads.every(harmless))
    return medium(
      "What it sends leaves your site, and may be about the people who use it. Check that you trust this service.",
    );
  return low(
    reads.length
      ? "What it could send is public already, or only totals."
      : "It has nothing of yours to send there.",
  );
}
