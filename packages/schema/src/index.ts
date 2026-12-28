import { erasableProblem as problemWith } from "@contentflurry/collections";
import { type FieldDef, settings } from "./f.ts";

export {
  type ContentType,
  type ErasableField,
  erasableFields,
  explicitProblem,
  isCollection,
  type RateLimit,
  rateLimitProblem,
  routeParams,
  startingData,
  type,
  typeToZod,
} from "@contentflurry/collections";
export {
  type Field,
  type FieldDef,
  f,
  type Holds,
  type HoldsAll,
  type Kept,
  type KeptOf,
  linksTo,
  settings,
  type TaxRecordDays,
} from "./f.ts";
export type { PluginContentType } from "./plugin-content.ts";

/** What's wrong with how fields say when they're erased. How long tax law needs one is a setting (D-213). */
export const erasableProblem = (
  fields: Readonly<Record<string, FieldDef>>,
): ReturnType<typeof problemWith> => problemWith(fields, Object.values(settings));
