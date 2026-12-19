import { type ContentType, currencyProblem, type TypeDef, toTypeDef } from "@contentflurry/schema";
import { z } from "zod";
import { fieldNameProblem, kindNameProblem, sensitiveProblem } from "../access/role.ts";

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
  content: z
    .record(
      z.string().refine((name) => !kindNameProblem(name), {
        error: (issue) => kindNameProblem(String(issue.input)) ?? "use another name",
      }),
      z
        .custom<ContentType>(isContentType, "describe it as { fields: { … } }")
        .superRefine((t, ctx) => {
          for (const name of Object.keys(t.fields)) {
            const message = fieldNameProblem(name);
            if (message) ctx.addIssue({ code: "custom", message, path: ["fields", name] });
            const field = t.fields[name];
            const money = field?.kind === "number" && field.currency !== undefined;
            const wrong = money ? currencyProblem(field.currency) : null;
            if (wrong)
              ctx.addIssue({ code: "custom", message: wrong, path: ["fields", name, "currency"] });
          }
          const apart = sensitiveProblem(toTypeDef(t));
          if (apart) ctx.addIssue({ code: "custom", message: apart, path: ["fields"] });
          if (t.single && t.url !== undefined)
            ctx.addIssue({
              code: "custom",
              message: "there's only one, so it has no page of its own: leave out `url`",
              path: ["url"],
            });
          const personal = t.personal;
          if (!personal) return;
          if (t.fields[personal.emailField]?.kind !== "text")
            ctx.addIssue({
              code: "custom",
              message: "`personal.emailField` has to name a text field",
              path: ["personal", "emailField"],
            });
          for (const f of personal.otherFields ?? [])
            if (!Object.hasOwn(t.fields, f))
              ctx.addIssue({
                code: "custom",
                message: `there's no field ${f} for \`personal.otherFields\``,
                path: ["personal", "otherFields"],
              });
          for (const f of personal.keepForTax ?? [])
            if (f !== personal.emailField && !(personal.otherFields ?? []).includes(f))
              ctx.addIssue({
                code: "custom",
                message: `${f} has to be \`personal.emailField\` or in \`personal.otherFields\``,
                path: ["personal", "keepForTax"],
              });
        })
        .transform((t): TypeDef => toTypeDef(t)),
    )
    .default({}),
});

export type ContentFlurryConfigInput = z.input<typeof configSchema>;
export type ContentFlurryConfig = z.output<typeof configSchema>;

export function defineConfig(config: ContentFlurryConfigInput): ContentFlurryConfigInput {
  return config;
}

function isContentType(value: unknown): value is ContentType {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { fields?: unknown };
  return typeof v.fields === "object" && v.fields !== null;
}
