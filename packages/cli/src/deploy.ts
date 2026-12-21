import { randomBytes } from "node:crypto";
import { isAbsolute } from "node:path";
import { checkEnv } from "@contentflurry/core";

/** Asks one question and gives back the answer (the real CLI reads the terminal). */
export type Ask = (question: string) => Promise<string>;

const targets = {
  "1": "this computer",
  "2": "Node.js hosting (Hostinger, Render, Railway and similar)",
  "3": "a server of your own (VPS)",
  "4": "plain files on a static host (Cloudflare Pages, Netlify)",
} as const;
type Target = keyof typeof targets;

async function choose(ask: Ask, out: (line: string) => void): Promise<Target> {
  out("Where will the site run?");
  for (const [k, v] of Object.entries(targets)) out(`  ${k}. ${v}`);
  for (;;) {
    const a = (await ask("Choose 1 to 4: ")).trim();
    if (a in targets) return a as Target;
    out("Please type 1, 2, 3 or 4.");
  }
}

async function address(ask: Ask, out: (line: string) => void): Promise<string> {
  for (;;) {
    let a = (await ask("Your site's address, such as https://example.com: ")).trim();
    if (a && !/^\w+:\/\//.test(a)) a = `https://${a}`;
    if (!URL.canParse(a)) {
      out("That isn't a web address. Type it like https://example.com.");
      continue;
    }
    const url = new URL(a);
    if (url.protocol !== "https:") {
      out(
        "Live sites need https://, so passkeys work and sign-ins stay private. Turn on SSL at your host, and use https:// here.",
      );
      continue;
    }
    return url.origin;
  }
}

async function dataFolder(
  ask: Ask,
  out: (line: string) => void,
  suggestion: string,
): Promise<string> {
  for (;;) {
    const a =
      (await ask(`Folder for your content, images and backups [${suggestion}]: `)).trim() ||
      suggestion;
    if (a.includes("<your-user>")) {
      out(
        "Type the folder with your account name in place of <your-user> (on Hostinger it's shown under Files, such as /home/u123456789/contentflurry-data).",
      );
      continue;
    }
    if (!isAbsolute(a)) {
      out(
        "Use a full path that starts with /, outside the folder you deploy, so a redeploy can't delete your content.",
      );
      continue;
    }
    return a;
  }
}

/**
 * `contentflurry deploy`: asks where the site will run, makes the secret, and prints the exact
 * settings and steps for that host, checked the same way `start` checks them. It writes no files,
 * so a secret can't end up committed by accident.
 */
export async function runDeploy(
  siteDir: string,
  ask: Ask,
  out: (line: string) => void,
): Promise<number> {
  out(
    "Let's get your site ready to go live. Nothing is uploaded or changed; you'll get settings to paste and steps to follow.\n",
  );
  const target = await choose(ask, out);

  if (target === "1") {
    out("\nOn your own computer nothing needs setting up. Run:\n");
    out(`  npx contentflurry dev ${siteDir}\n`);
    out(
      "It prints a one-time link to sign in. Your site is private to your computer until you deploy it somewhere.",
    );
    return 0;
  }

  const url = await address(ask, out);

  if (target === "4") {
    out("\nExport the published site as plain files, then upload the folder:\n");
    out(`  npx contentflurry export ${url} ${siteDir} --out ${siteDir}/dist`);
    out(
      `  npx wrangler pages deploy ${siteDir}/dist --project-name my-site   (Cloudflare Pages, for example)\n`,
    );
    out(
      "You keep writing in the admin on your computer and export again whenever you publish. No secret is needed: the admin never goes online.",
    );
    return 0;
  }

  const user = target === "2" ? "/home/<your-user>" : "/var/lib";
  const settings: Record<string, string> = {
    CONTENTFLURRY_PUBLIC_URL: url,
    CONTENTFLURRY_SECRET: randomBytes(32).toString("base64url"),
    CONTENTFLURRY_DATA_DIR: await dataFolder(ask, out, `${user}/contentflurry-data`),
    CONTENTFLURRY_HOST: target === "2" ? "0.0.0.0" : "127.0.0.1",
  };

  const problems = checkEnv(settings, { production: true });
  for (const p of problems) out(`\n[${p.level}] ${p.name} ${p.problem}\n    How to fix: ${p.fix}`);
  if (problems.some((p) => p.level === "error")) return 1;

  out(
    "\nAdd these environment settings at your host. Keep the secret private: anyone with it can sign in as you.\n",
  );
  for (const [k, v] of Object.entries(settings)) out(`  ${k}=${v}`);

  if (target === "2") {
    out(`
Then, in your host's control panel (on Hostinger: Websites → Create site → Web App):
  1. Connect the GitHub repository with your site, or upload the folder as a zip, without node_modules and data.
  2. Choose Node.js 24 and the npm package manager.
  3. Start file: server.js. There's nothing to build.
  4. Paste the settings above as environment variables, and turn on SSL for ${new URL(url).host}.
  5. Deploy. Then, from the host's terminal (SSH) and with the settings above, run: npx contentflurry setup-link ${siteDir}
     On Hostinger: https://contentflurry.com/guides/publish-and-host#on-hostinger`);
  } else {
    out(`
Then, on the server:
  1. Install Node.js 24, copy your site folder there without node_modules and data, and run in it: npm ci
  2. Put the settings above in your service manager (for systemd, an EnvironmentFile readable only by the service).
  3. Keep this running: npx contentflurry start ${siteDir}
  4. Put a web server in front for HTTPS. With Caddy:
       ${new URL(url).host}
       reverse_proxy 127.0.0.1:4321
  5. Sign in the first time with: npx contentflurry setup-link ${siteDir}`);
  }
  out(`
Before going live, check everything with the same settings: npx contentflurry doctor --production ${siteDir}
The full guide: https://contentflurry.com/guides/publish-and-host`);
  return 0;
}
