import type { ContentFlurryError } from "./content-flurry-error.ts";

export {
  newReference,
  type Problem,
  problemFor,
  statusMessage,
  statusMessages,
} from "@contentflurry/errors";
export { toProblem } from "./content-flurry-error.ts";
export const statusOf = (err: ContentFlurryError): number => err.status;
