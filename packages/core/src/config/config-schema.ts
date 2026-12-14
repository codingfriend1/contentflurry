import { z } from "zod";

const localeCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, "must look like `en` or `en-US`");

export const configSchema = z.strictObject({
  site: z
    .strictObject({
      defaultLocale: localeCode.default("en"),
      locales: z.array(localeCode).min(1).default(["en"]),
    })
    .default({ defaultLocale: "en", locales: ["en"] })
    .refine((s) => s.locales.includes(s.defaultLocale), {
      message: "defaultLocale must be one of locales",
      path: ["defaultLocale"],
    }),
  theme: z.string().min(1).default("@contentflurry/theme-starter"),
  plugins: z.array(z.string().min(1)).default([]),
  // Typed by the schema DSL in step 2; until then only the shape of the map is checked.
  types: z
    .record(z.string().regex(/^[a-z][a-z0-9_]*$/, "type names are lower_snake_case"), z.unknown())
    .default({}),
});

export type ContentFlurryConfigInput = z.input<typeof configSchema>;
export type ContentFlurryConfig = z.output<typeof configSchema>;

export function defineConfig(config: ContentFlurryConfigInput): ContentFlurryConfigInput {
  return config;
}
