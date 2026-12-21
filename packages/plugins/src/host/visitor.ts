import { isRecord } from "@contentflurry/core";
import type { PluginEvent } from "../definition.ts";
import { type Asking, given, mistake, type Running } from "./running.ts";

/** What a plugin keeps for one visitor, and what they choose. */
export class VisitorAsks {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /**
   * Counting one of the plugin's events, taking it back, and what whoever's asking recorded (D-239).
   */
  event(
    { p, info, voter, member, still }: Asking,
    verb: "record" | "undo" | "recorded",
    args: unknown,
  ): unknown {
    const { event, id, choice, value = 1, details } = given(args);
    const stop = (why: string): never => {
      throw mistake(`insights.${verb}: ${why}`);
    };
    const name = String(event);
    const is = Object.hasOwn(info.insights, name) ? info.insights[name] : undefined;
    if (!is) return stop(`"${name}" isn't in the plugin's \`insights\`.`);
    if (id !== undefined && typeof id !== "string")
      return stop("`id` is the id of an item, such as `doc.id`.");
    const about = id ?? "";
    const { insights } = this.host.broker;
    if (verb !== "recorded" && still)
      return stop("it only works when something happens, not while a page or a check waits.");

    // Until the owner turns that on, nothing is kept about who, so every time counts.
    const per = is.onePer?.filter((one) => one !== "day" || insights.countsDays());
    if (verb !== "record" && !is.onePer)
      return stop(
        `"${name}" counts every time, so nobody knows whose it was. Give it \`onePer\` first.`,
      );
    // Where nobody is asking, such as in a schedule or a page that everyone gets.
    const nobody = !voter && !member;
    const by = {
      member: member && { member: member.id },
      browser: voter && { browser: voter.key },
      day: voter?.place && { day: voter.place },
    };
    const whose = per?.map((one) => by[one]).find((one) => one) || undefined;
    if (verb === "recorded") {
      const said = whose ? insights.recorded(p, name, about, whose) : null;
      return said !== null && is.choices?.includes(said) ? said : said !== null || null;
    }
    if (is.onePer && nobody)
      return stop(
        `"${name}" counts once for each person, so it only works in an action, when a visitor presses something.`,
      );
    if (!whose && (verb === "undo" || (is.onePer && !is.onePer.includes("day")))) return false;
    const done =
      verb === "undo"
        ? insights.undo(p, name, about, whose ?? {})
        : insights.record(
            p,
            name,
            { documentId: about, ...this.said(is, { choice, value, details }, stop) },
            whose,
          );
    // For a day, nothing is kept in the browser either.
    if (done && whose && voter && !("day" in whose)) {
      voter.mine = true;
      if ("browser" in whose && verb === "record") voter.keep = true;
    }
    return done;
  }

  /** What a plugin says happened, once it's all something its definition lists. */
  private said(
    is: PluginEvent,
    { choice, value, details }: { choice: unknown; value: unknown; details: unknown },
    stop: (why: string) => never,
  ): { choice: string; value: number; details: Record<string, string> } {
    if (is.choices && !is.choices.includes(String(choice)))
      stop(
        choice === undefined
          ? `it needs a \`choice\`, such as "${is.choices[0]}".`
          : `"${String(choice)}" isn't one of its \`choices\`.`,
      );
    if (!is.choices && choice !== undefined)
      stop("it has no `choices` in the plugin's `insights`.");
    if (!Number.isSafeInteger(value) || !value || Math.abs(value as number) > 1_000_000)
      stop("`value` is a whole number other than 0, and at most a million.");
    if (is.onePer && (value as number) < 0)
      stop("`value` can't be below 0 for what counts once for each person. Use `insights.undo`.");
    if (details !== undefined && !isRecord(details))
      stop('`details` is an object, such as { file: "guide.pdf" }.');
    const saying: Record<string, string> = {};
    for (const [name, said] of Object.entries(isRecord(details) ? details : {})) {
      if (said === undefined || said === null) continue;
      const values = is.details && Object.hasOwn(is.details, name) ? is.details[name] : undefined;
      if (!values) return stop(`"${name}" isn't one of its \`details\`.`);
      if (!values.map(String).includes(String(said)))
        stop(`"${String(said)}" isn't one of the values its \`${name}\` lists.`);
      saying[name] = String(said);
    }
    return { choice: is.choices ? String(choice) : "", value: value as number, details: saying };
  }

  /** What's kept for the visitor who's asking, such as their cart (D-208). */
  remember({ p, info, voter, still }: Asking, fn: "recall" | "remember", args: unknown): unknown {
    const { name, value } = given(args);
    const kept =
      typeof name === "string" && Object.hasOwn(info.remembers, name) && info.remembers[name];
    if (typeof name !== "string" || !kept)
      throw mistake(
        `${fn === "recall" ? "user.get" : "user.set"}: "${String(name)}" isn't in the plugin's \`remembers\`.`,
      );
    // A page everyone gets is the same for everyone, so it never knows who's looking.
    if (fn === "recall")
      return voter ? this.host.broker.remembered.recall(p, name, voter.key) : null;
    if (still || !voter)
      throw mistake("user.set only works in an action, when a visitor presses something.");
    this.host.broker.remembered.remember(p, name, voter.key, value ?? null, kept.days);
    if (value !== null && value !== undefined) Object.assign(voter, { keep: true, mine: true });
    return null;
  }
}
