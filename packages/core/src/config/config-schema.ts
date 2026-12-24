import { currencyProblem } from "@contentflurry/collections/formats";
import {
  type ContentType,
  erasableProblem,
  explicitProblem,
  type FieldDef,
  rateLimitProblem,
} from "@contentflurry/schema";
import { z } from "zod";
import { fieldNameProblem, kindNameProblem, sensitiveProblem } from "../access/role.ts";

const localeCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, "must look like `en` or `en-US`");

/** Only what a content type says, so a name that means nothing isn't carried along. */
const known = (t: ContentType): ContentType => {
  const keys = ["label", "one", "titleField", "drafts", "route", "single", "rateLimit"] as const;
  return Object.assign(
    { fields: t.fields },
    ...keys.flatMap((k) => (t[k] === undefined ? [] : [{ [k]: t[k] }])),
  );
};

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
          const outside = explicitProblem(t);
          if (outside) ctx.addIssue({ code: "custom", message: outside, path: ["titleField"] });
          const apart = sensitiveProblem(t);
          if (apart) ctx.addIssue({ code: "custom", message: apart, path: ["fields"] });
          if (t.single && t.route !== undefined)
            ctx.addIssue({
              code: "custom",
              message: "there's only one, so it has no page of its own: leave out `route`",
              path: ["route"],
            });
          if ("public" in t)
            ctx.addIssue({
              code: "custom",
              message:
                "a type that's published like a post without pages says `drafts: true` now, and who can read it is up to roles",
              path: ["public"],
            });
          if ("url" in t)
            ctx.addIssue({
              code: "custom",
              message:
                'the address of each item\'s page is called `route` now, such as `route: "/shop/:slug"`',
              path: ["url"],
            });
          const problem = erasableProblem(t.fields);
          if (problem)
            ctx.addIssue({
              code: "custom",
              message: problem.message,
              path: ["fields", problem.field],
            });
          const limit = t.rateLimit === undefined ? null : rateLimitProblem(t.rateLimit);
          if (limit) ctx.addIssue({ code: "custom", message: limit, path: ["rateLimit"] });
          // Other names that mean nothing are harmless, but someone counts on this one.
          if ("personal" in t)
            ctx.addIssue({
              code: "custom",
              message:
                "mark each field instead, such as `name: f.text({ eraseOnRequest: true, autoEraseAfterDays: 365 })`",
              path: ["personal"],
            });
        })
        .transform(known),
    )
    .default({}),
  /**
   * What the site keeps about each person who works here, such as a plan, for permissions that ask
   * about whoever asks (`asker`). Only the Owner and a Manager set them, except a field with `self: true`.
   */
  people: z
    .strictObject({
      fields: z
        .record(
          z.string().refine((name) => !fieldNameProblem(name), {
            error: (issue) => fieldNameProblem(String(issue.input)) ?? "use another name",
          }),
          z.custom<FieldDef>(
            (f) =>
              typeof f === "object" &&
              f !== null &&
              typeof (f as { kind?: unknown }).kind === "string",
            'describe it with f, such as f.choice(["free", "paid"])',
          ),
        )
        .refine((all) => Object.keys(all).length <= 30, "people can have up to 30 fields"),
    })
    .default({ fields: {} }),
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
