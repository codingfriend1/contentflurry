import type { TypeDef } from "@contentflurry/schema";
import { currencyProblem } from "@contentflurry/schema";
import { z } from "zod";
import { fieldNameProblem, kindNameProblem } from "../access/role.ts";

const localeCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, "must look like `en` or `en-US`");

export const configSchema = z.strictObject({
  site: z
    .strictObject({
      defaultLocale: localeCode.default("en"),
      locales: z.array(localeCode).min(1).default(["en"]),
      /** The public address, for feeds, the sitemap and links shared on social sites. Without it, the address the page was asked for is used. */
      url: z
        .url({ protocol: /^https?$/ })
        .transform((u) => u.replace(/\/+$/, ""))
        .optional(),
      /** How many versions of each post or page to keep. The live version and the draft are always kept. */
      keepVersions: z.int().min(2).max(10_000).default(30),
      /** How many days to keep the activity log (sign-ins, refused requests, every change). */
      keepActivityDays: z.int().min(7).max(3650).default(90),
    })
    .default({ defaultLocale: "en", locales: ["en"], keepVersions: 30, keepActivityDays: 90 })
    .refine((s) => s.locales.includes(s.defaultLocale), {
      message: "defaultLocale must be one of locales",
      path: ["defaultLocale"],
    }),
  theme: z.string().min(1).default("@contentflurry/theme-starter"),
  plugins: z.array(z.string().min(1)).default([]),
  types: z
    .record(
      z.string().refine((name) => !kindNameProblem(name), {
        error: (issue) => kindNameProblem(String(issue.input)) ?? "use another name",
      }),
      z
        .custom<TypeDef>(isTypeDef, "use type.collection({...}) or type.singleton({...})")
        .superRefine((def, ctx) => {
          for (const name of Object.keys(def.fields)) {
            const message = fieldNameProblem(name);
            if (message) ctx.addIssue({ code: "custom", message, path: ["fields", name] });
            const field = def.fields[name];
            const money = field?.kind === "number" && field.currency !== undefined;
            const wrong = money ? currencyProblem(field.currency) : null;
            if (wrong)
              ctx.addIssue({ code: "custom", message: wrong, path: ["fields", name, "currency"] });
          }
          if (def.personal && def.fields[def.personal.email]?.kind !== "text")
            ctx.addIssue({
              code: "custom",
              message: "`personal.email` has to name a text field",
              path: ["personal", "email"],
            });
          for (const f of def.personal?.fields ?? [])
            if (!Object.hasOwn(def.fields, f))
              ctx.addIssue({
                code: "custom",
                message: `there's no field ${f}`,
                path: ["personal", "fields"],
              });
          for (const f of def.personal?.forTax ?? [])
            if (f !== def.personal?.email && !(def.personal?.fields ?? []).includes(f))
              ctx.addIssue({
                code: "custom",
                message: `${f} has to be in \`personal.email\` or \`personal.fields\``,
                path: ["personal", "forTax"],
              });
        }),
    )
    .default({}),
});

export type ContentFlurryConfigInput = z.input<typeof configSchema>;
export type ContentFlurryConfig = z.output<typeof configSchema>;

export function defineConfig(config: ContentFlurryConfigInput): ContentFlurryConfigInput {
  return config;
}

function isTypeDef(value: unknown): value is TypeDef {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { kind?: unknown; fields?: unknown };
  return (
    (v.kind === "collection" || v.kind === "singleton") &&
    typeof v.fields === "object" &&
    v.fields !== null
  );
}
