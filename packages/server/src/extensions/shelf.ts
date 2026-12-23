import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);

// Themes that ship with ContentFlurry, offered on the admin's Theme page.
export const builtInThemes = [
  {
    id: "editorial",
    pkg: "@contentflurry/theme-editorial",
    name: "Editorial",
    blurb: "A magazine-style front page with a featured story, serif headings and roomy articles.",
  },
  {
    id: "starter",
    pkg: "@contentflurry/theme-starter",
    name: "Starter",
    blurb: "A plain, fast layout: a list of posts and simple pages. A good base to build on.",
  },
];

// Plugins that ship with ContentFlurry, offered on the admin's Plugins page.
export const builtInPlugins = [
  {
    id: "related-posts",
    pkg: "@contentflurry/plugin-related-posts",
    label: "Related posts",
    blurb:
      "Shows a few posts about the same things under each post, going by the tags and categories they share.",
  },
  {
    id: "reactions",
    pkg: "@contentflurry/plugin-reactions",
    label: "Reactions",
    blurb:
      "Visitors can give a heart, a thumbs up or stars to what you write. Each counts once, and nobody has to say who they are.",
  },
  {
    id: "insights",
    pkg: "@contentflurry/plugin-insights",
    label: "Insights",
    blurb:
      "A page of charts in the admin: what's read, where readers came from, how far they got and on what device. It uses the count of readers under Readers, which never knows who anyone is.",
  },
  {
    id: "contact",
    pkg: "@contentflurry/plugin-contact",
    label: "Contact form",
    blurb: "A form on your contact page, so people can write to you without seeing your address.",
    page: { title: "Contact", slugs: ["contact", "contact-us"] },
  },
  {
    id: "mailchimp",
    pkg: "@contentflurry/plugin-mailchimp",
    label: "Mailchimp",
    blurb:
      "For a list you keep in Mailchimp: a signup form, and an email there for each new post. You need an account. Without one, use Subscribers under Audience instead.",
  },
];

/** The folder a theme or a plugin is in, from its path in the site or its name in npm. */
export function themeDir(siteDir: string, theme: string): string {
  if (theme.startsWith(".") || theme.startsWith("/")) return resolve(siteDir, theme);
  return dirname(require.resolve(`${theme}/package.json`));
}

/** The words that install one exact version, for the package manager this site was made with. */
export function installCommand(siteDir: string): string {
  const uses = (file: string) => existsSync(join(siteDir, file));
  if (uses("pnpm-lock.yaml")) return "pnpm add --save-exact";
  if (uses("yarn.lock")) return "yarn add --exact";
  if (uses("bun.lock")) return "bun add --exact";
  return "npm install --save-exact";
}
