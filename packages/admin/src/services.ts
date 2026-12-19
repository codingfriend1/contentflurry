import { GroupService, PeopleService, TeamService } from "@contentflurry/core";
import { adminPeopleFor, teamsFor } from "@contentflurry/schema/admin";
import { groupsFor } from "@contentflurry/schema/people";
import type { Session } from "./tools.ts";

/**
 * People, groups and teams, in the same words a plugin uses (D-226), as whoever is signed in. A page
 * changes them here, and the broker checks what that person may do as for everything else.
 */
export function adminServices({ broker, me }: Pick<Session, "broker" | "me">) {
  const people = new PeopleService(broker);
  const groups = new GroupService(broker);
  const teams = new TeamService(broker);
  return {
    people: adminPeopleFor((kind, verb, ask) => people.answer(me(), kind, verb, ask)),
    groups: groupsFor((verb, ask) => groups.answer(me(), verb, ask)),
    teams: teamsFor((verb, ask) => teams.answer(me(), verb, ask)),
  };
}
