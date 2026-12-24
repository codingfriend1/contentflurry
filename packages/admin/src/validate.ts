import { check, type Problem } from "@contentflurry/collections/validation";
import type { FieldDef, HoldsAll } from "@contentflurry/schema";
import type { Context, MiddlewareHandler } from "hono";
import { validator } from "hono/validator";

// It moves to a library of its own once the field descriptions are one.

type Fields = Readonly<Record<string, FieldDef>>;

/** A form only carries text, so it's read as what the field holds. */
function fromText(field: FieldDef, sent: unknown): unknown {
  const all = [sent].flat().filter((v) => v !== undefined);
  const last = all.at(-1);
  if (field.kind === "boolean") return last === "true" || last === "on";
  if ("many" in field && field.many) return all.filter((v) => v !== "");
  if (typeof last !== "string") return last;
  const text = last.trim();
  if (text === "") return null;
  // Text that isn't a number stays as it is, so whoever sent it hears about it.
  return field.kind === "number" && Number.isFinite(Number(text)) ? Number(text) : text;
}

/**
 * Checks a form against a description, and gives the handler typed values with
 * `c.req.valid("form")`. A name nobody described is refused, except the page's own, which start
 * with a line, such as `_csrf`.
 */
export function validate<const F extends Fields>(
  described: F,
  wrong: (c: Context, problems: Problem[]) => Response | Promise<Response>,
): MiddlewareHandler<
  // biome-ignore lint/suspicious/noExplicitAny: any app's sections can use it.
  any,
  string,
  { in: { form: HoldsAll<F> }; out: { form: HoldsAll<F> } }
> {
  return validator("form", (sent: Record<string, unknown>, c: Context) => {
    const typed: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(sent))
      if (!name.startsWith("_"))
        typed[name] = described[name] ? fromText(described[name], value) : value;
    for (const [name, field] of Object.entries(described))
      typed[name] ??= fromText(field, sent[name]);
    const { values, problems } = check(described, typed);
    return problems.length ? wrong(c, problems) : values;
  }) as never;
}
