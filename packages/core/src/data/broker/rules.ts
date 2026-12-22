import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { Publishing } from "../rules/publishing.ts";
import { Rules } from "../rules/rules.ts";
import { Search } from "./search.ts";
import type { DocRow } from "./types.ts";

/** What's looked at before something goes live. */
export abstract class RuleLayer extends Search {
  /** What has to be right first (D-155). */
  readonly rules = new Rules({
    ...this.context(),
    ...this.forPublishing(),
    types: this.types,
    siteUrl: this.siteUrl,
    roles: this.roles,
    reading: this,
    withoutSensitive: (type, data) => this.withoutSensitive(type, data),
  });

  /** What plugins say about it (D-113), and what didn't go as planned. */
  readonly publishing = new Publishing({
    ...this.context(),
    ...this.forPublishing(),
    ownerMail: this.ownerMail,
    pluginJobs: this.pluginJobs,
    isCollected: (type) => this.collectedTypes.has(type),
  });

  private forPublishing() {
    return {
      holds: (p: Principal, op: Operation, table: string, record?: DocRow) =>
        this.holds(p, op, table, record),
      row: (id: string) => this.row(id),
      versionData: (id: string) => this.versionData(id),
      titleOf: (type: string) => this.titleOf(type),
      one: (type: string) => this.one(type),
      typeDef: (type: string) => this.typeDef(type),
    };
  }
}
