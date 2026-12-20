import { type Asking, given, mistake, type Running } from "./running.ts";

/** What a plugin keeps for one visitor, and what they choose. */
export class VisitorAsks {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** Voting and answering a poll for the one who's asking, and what they chose (D-167). */
  vote({ p, info, voter, still }: Asking, args: unknown): unknown {
    const { verb, id, choice, name: asked } = given(args);
    const stop = (why: string): never => {
      throw mistake(`user.${verb}: ${why}`);
    };
    const kind = /poll/.test(String(verb)) ? "polls" : "votes";
    const names = Object.keys(info[kind]);
    if (asked === undefined && names.length > 1)
      return stop(`say which, such as "${names[0]}", since the plugin has several \`${kind}\`.`);
    const name = String(asked ?? names[0]);
    if (!names.includes(name))
      return stop(
        names.length
          ? `"${name}" isn't in the plugin's \`${kind}\`.`
          : `the plugin has no \`${kind}\`.`,
      );
    if (typeof id !== "string") return stop("it needs the id of an item, such as `doc.id`.");
    // A page everyone gets is the same for everyone, so it never knows who's looking.
    const mine = () => (voter ? this.host.broker.votes.mine(p, name, id, voter.key) : null);
    if (verb === "voted") return mine() !== null;
    if (verb === "polled") return mine();
    if (still || !voter)
      return stop("it only works in an action, when a visitor presses something.");
    const choices = info.polls[name]?.choices ?? [];
    if (verb === "poll" && !choices.includes(String(choice)))
      return stop(`"${String(choice)}" isn't one of its \`choices\`.`);
    const value = verb === "vote" ? "yes" : verb === "poll" ? String(choice) : null;
    const done = this.host.broker.votes.cast(p, name, id, value, voter.key);
    if (done && value !== null) voter.voted = true;
    return done;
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
    if (value !== null && value !== undefined) voter.voted = true;
    return null;
  }
}
