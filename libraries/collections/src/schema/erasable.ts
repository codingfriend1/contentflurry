import type { FieldDef, SettingName } from "./define.ts";
import type { ContentType } from "./kinds.ts";

/** A field that's erased when the person it's about asks, and how long it's kept. */
export interface ErasableField {
  name: string;
  /** The most: it's erased this many days after the item last changed. */
  autoEraseAfterDays: number;
  /** The least, even when they ask: days after the item last changed, or what a setting says. */
  requiredPreservationDays: number | SettingName;
}

type Fields = Readonly<Record<string, FieldDef>>;
const isEmail = (field: FieldDef | undefined) => field?.kind === "text" && field.format === "email";

/** What's erased in a type whose items are each about one person, or null. */
export function erasableFields({ fields }: Pick<ContentType, "fields">): {
  /** The field with their address, which is how the site finds the items about someone. */
  emailField: string;
  /** All of them, the address first. */
  fields: readonly ErasableField[];
} | null {
  const all = Object.entries(fields).flatMap(([name, f]): ErasableField[] =>
    f.eraseOnRequest
      ? [
          {
            name,
            autoEraseAfterDays: f.autoEraseAfterDays ?? mostDays,
            requiredPreservationDays: f.requiredPreservationDays ?? 0,
          },
        ]
      : [],
  );
  const address = all.find(({ name }) => isEmail(fields[name]));
  if (!address) return null;
  return { emailField: address.name, fields: [address, ...all.filter((f) => f !== address)] };
}

const mostDays = 3650;
const someDays = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= mostDays;

/**
 * What's wrong with how the fields of a type say when they're erased, and the field it's about.
 * `settings` are the app's own that can say how long a field is preserved, instead of a number.
 */
export function erasableProblem(
  fields: Fields,
  settings: readonly SettingName[] = [],
): { field: string; message: string } | null {
  const marked: [string, FieldDef][] = [];
  for (const [field, def] of Object.entries(fields)) {
    const { eraseOnRequest, requiredPreservationDays: least, autoEraseAfterDays: most } = def;
    if (!eraseOnRequest && least === undefined && most === undefined) continue;
    if (eraseOnRequest !== true)
      return {
        field,
        message: "add `eraseOnRequest: true`, which the other options about erasing need",
      };
    if (
      least !== undefined &&
      !(settings as readonly unknown[]).includes(least) &&
      !(least === 0 || someDays(least))
    )
      return {
        field,
        message: `\`requiredPreservationDays\` is up to ${mostDays} days${settings.map((name) => `, or \`${name}\``).join("")}. Leave it out to erase the field as soon as they ask`,
      };
    if (!someDays(most))
      return {
        field,
        message: `say when it's erased if nobody asks, from 1 to ${mostDays} days: \`autoEraseAfterDays: 365\``,
      };
    if (typeof least === "number" && least > Number(most))
      return {
        field,
        message: `it can't be preserved for ${least} days and erased after ${most}. Make \`autoEraseAfterDays\` at least as long as \`requiredPreservationDays\``,
      };
    marked.push([field, def]);
  }
  const [first] = marked;
  if (!first) return null;
  const [address, second] = marked.filter(([, field]) => isEmail(field));
  if (!address)
    return {
      field: first[0],
      message:
        "the site finds what's about someone by their address, so the type needs that too: `email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 365 })`",
    };
  if (second)
    return {
      field: second[0],
      message: `each item is about one person, and \`${address[0]}\` already has their address. Make this one an \`f.text\``,
    };
  const kept = address[1].autoEraseAfterDays ?? 0;
  const longer = marked.find(([, field]) => (field.autoEraseAfterDays ?? 0) > kept);
  return longer
    ? {
        field: longer[0],
        message: `it's kept longer than \`${address[0]}\`, and without the address the site can't find it when they ask. Keep \`${address[0]}\` at least as long`,
      }
    : null;
}
