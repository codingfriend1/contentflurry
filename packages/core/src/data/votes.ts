import { createHash } from "node:crypto";
import type { Principal } from "../access/principal.ts";
import type { BrokerHost } from "./members.ts";

/**
 * What visitors press (D-167): hearts, stars, or an answer they pick. Each is one small row: which
 * page, which answer, and a scrambled number that says it's the same browser as before. The number is
 * different for every page and every question, so nobody can tell that two were the same person, and
 * there's no time, name or address beside it.
 *
 * Votes belong to the plugin that asked. It only ever sees how many there are, and what the visitor
 * it's answering right now chose.
 */
export interface VoteCount {
  total: number;
  /** How many chose each answer. */
  by: Record<string, number>;
}

/** A page everyone can open, and what was chosen on it. */
export interface VotedPage extends VoteCount {
  id: string;
  title: string;
  url: string | null;
}

/** One answer to one question of a plugin, such as a heart in Reactions. */
export interface VoteAnswer {
  plugin: string;
  name: string;
  value: string;
}

/** On one page. A number beyond this is more likely a mistake. */
export const mostBrought = 100_000;

/** What votes need from the broker. */
interface VoteHost extends BrokerHost {
  titleOf(documentId: string): string;
  pathOf(documentId: string): string | null;
}

/** The secret in a visitor's own browser. It's never stored here, only what's made from it. */
export type VoterKey = string;

export class Votes {
  private readonly host: VoteHost;

  constructor(host: VoteHost) {
    this.host = host;
  }

  /** What was chosen on one page, and what this visitor chose, if it's known who's asking. */
  count(
    p: Principal,
    name: string,
    id: string,
    voter?: VoterKey,
  ): VoteCount & { mine: string | null } {
    const here = { plugin: pluginOf(p), name, documentId: id };
    const by: Record<string, number> = {};
    for (const { value, n } of this.host.db.ask(
      "SELECT value, COUNT(*) AS n FROM votes WHERE plugin = ? AND name = ? AND document_id = ? GROUP BY value",
      here.plugin,
      name,
      id,
    ) as { value: string; n: number }[])
      by[value] = n;
    const mine = voter
      ? this.host.db.votes.find({ ...here, voter: scrambled(voter, here) }).first()
      : null;
    return { total: totalOf(by), by, mine: mine?.value ?? null };
  }

  /** Choose something on a page that's live, or take it back with `null`. Whether it could be done. */
  cast(p: Principal, name: string, id: string, value: string | null, voter: VoterKey): boolean {
    const here = { plugin: pluginOf(p), name, documentId: id };
    const live = { $in: ["published" as const, "published_with_changes" as const] };
    if (!this.host.db.documents.find({ id, status: live, deletedAt: { $exists: false } }).any())
      return false;
    const row = { ...here, voter: scrambled(voter, here) };
    // Not in the activity log: that's for what people who run the site do.
    this.host.tx(() => {
      if (value === null) this.host.db.votes.find(row).remove();
      else this.host.db.votes.put({ ...row, value });
    });
    return true;
  }

  /**
   * Bring over how often something was chosen on another site. Each becomes a row like any other,
   * from nobody in particular. Doing it again with a higher number adds only the difference.
   */
  bring(p: Principal, what: VoteAnswer, documentId: string, count: number): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "bring over what visitors chose" });
    const { plugin, name, value } = what;
    const here = { plugin: `plugin:${plugin}`, name, documentId, value };
    this.host.tx(() => {
      for (let i = 1; i <= Math.min(count, mostBrought); i++)
        this.host.db.votes.put({ ...here, voter: `old-${i}` });
    });
  }

  /** The live pages with the most of these, the first one the most. */
  most(p: Principal, name: string, limit: number): VotedPage[] {
    return this.top(pluginOf(p), name, limit);
  }

  /** The same, for the people who look after plugins. */
  forOwner(p: Principal, plugin: string, name: string, limit = 10): VotedPage[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see what visitors chose" });
    return this.top(`plugin:${plugin}`, name, limit);
  }

  private top(plugin: string, name: string, limit: number): VotedPage[] {
    const rows = this.host.db.ask(
      `SELECT v.document_id AS id, v.value, COUNT(*) AS n FROM votes v
       JOIN documents d ON d.id = v.document_id AND d.deleted_at IS NULL AND d.audience = 'everyone'
         AND d.status IN ('published', 'published_with_changes')
       WHERE v.plugin = ? AND v.name = ? GROUP BY v.document_id, v.value`,
      plugin,
      name,
    ) as { id: string; value: string; n: number }[];
    const pages = new Map<string, Record<string, number>>();
    for (const { id, value, n } of rows) pages.set(id, { ...pages.get(id), [value]: n });
    return [...pages]
      .map(([id, by]) => ({ id, by, total: totalOf(by) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, limit)
      .map((page) => ({
        ...page,
        title: this.host.titleOf(page.id),
        url: this.host.pathOf(page.id),
      }));
  }
}

const totalOf = (by: Record<string, number>) => Object.values(by).reduce((sum, n) => sum + n, 0);

function pluginOf(p: Principal): string {
  if (p.kind !== "plugin") throw new Error("Only a plugin has votes of its own.");
  return p.id;
}

const scrambled = (
  voter: VoterKey,
  { plugin, name, documentId }: { plugin: string; name: string; documentId: string },
) =>
  createHash("sha256")
    .update([voter, plugin, name, documentId].join("\n"))
    .digest("base64url")
    .slice(0, 22);
