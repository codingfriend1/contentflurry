import {
  type Need as AnyNeed,
  type Rule as AnyRule,
  type SavedRule as AnySavedRule,
  type Unmet as AnyUnmet,
  ruleFixes as fixesOf,
  needSchemaOf,
  ruleProblem as problemOf,
  type RuleWords,
  type RuleWorld,
  ruleSentence as sentenceOf,
} from "@contentflurry/proofreading";
import type { ContentType } from "@contentflurry/schema";
import { textOf } from "../content/search.ts";
import { checksFor, type ReadyCheck, readyChecks } from "./ready.ts";

// The rules are the proofreading library's (D-155). What's ours is the ready-made checks, which
// read the site, and how rich text reads as words.

export {
  type Condition,
  conditionOps,
  conditionsOf,
  ifOf,
} from "@contentflurry/authorization";
export {
  cleanRule,
  type NameOf,
  type RuleCondition,
  type RuleLevel,
  ruleConditionSchema,
  ruleFields,
  ruleLevels,
  ruleOps,
  ruleThan,
} from "@contentflurry/proofreading";

export type Rule = AnyRule<ReadyCheck>;
export type Need = AnyNeed<ReadyCheck>;
export type SavedRule = AnySavedRule<ReadyCheck>;
export type Unmet = AnyUnmet<ReadyCheck>;
export const needSchema = needSchemaOf(readyChecks);

const says: Record<ReadyCheck, string> = {
  pictures: "every picture must have a description",
  links: "links and buttons must lead somewhere",
  headings: "headings must not skip a level",
  title: "the title must not be too long for search results",
  summary: "there must be a summary",
};
const ours = { says: (check: string) => says[check as ReadyCheck] ?? check, textOf };

type Types = Record<string, ContentType>;

/** Why a rule can't be saved or count, or null. With `blanks`, a value may be left for the owner. */
export const ruleProblem = (
  rule: Rule,
  types: Types,
  allowed: readonly string[],
  blanks = false,
): string | null =>
  problemOf(
    rule,
    {
      types,
      allowed,
      checksOf: (type) => (types[type] ? checksFor(types[type] as ContentType) : []),
    },
    blanks,
  );

/** The whole rule in words: "When “Categories” is Reviews, “Rating” must be between 1 and 5." */
export const ruleSentence = (rule: Rule, words: Omit<RuleWords, "says">): string =>
  sentenceOf(rule, { ...words, ...ours });

/** What to put right for this rule, or nothing when it's met or doesn't count here. */
export const ruleFixes = (
  rule: Rule,
  data: Record<string, unknown>,
  world: Omit<RuleWorld, "says" | "textOf">,
): Omit<Unmet, "level">[] => fixesOf(rule, data, { ...world, ...ours }) as Omit<Unmet, "level">[];
