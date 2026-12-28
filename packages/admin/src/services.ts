import { PeopleService, siteContent } from "@contentflurry/core";
import { adminPeopleFor } from "@contentflurry/schema/admin";
import type { Session } from "./tools.ts";

/**
 * Content and people, in the same words a plugin uses (D-226), as whoever is signed in. The broker
 * checks what that person may do as for everything else, and has the rest, such as teams and groups.
 */
export function adminServices({ broker, me }: Pick<Session, "broker" | "me">) {
  return {
    content: siteContent(broker, me),
    people: adminPeopleFor((kind, verb, ask) =>
      new PeopleService(broker, me()).call(kind, verb, ask),
    ),
  };
}
