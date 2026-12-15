import { isAbsolute } from "node:path";

/** One problem with the environment settings, with what to do about it. */
export interface EnvProblem {
  /** "error" stops `contentflurry start`; "warn" is shown but the site still starts. */
  level: "error" | "warn";
  name: string;
  problem: string;
  fix: string;
}

export const knownEnv = [
  "CONTENTFLURRY_DISK_ENCRYPTED",
  "CONTENTFLURRY_SECRET",
  "CONTENTFLURRY_PUBLIC_URL",
  "CONTENTFLURRY_DATA_DIR",
  "CONTENTFLURRY_PORT",
  "CONTENTFLURRY_HOST",
  "CONTENTFLURRY_PROXIES",
  "CONTENTFLURRY_LOG_LEVEL",
  "CONTENTFLURRY_LOG_FORMAT",
  "CONTENTFLURRY_SITE_DIR",
] as const;

const generate = "Generate one with `contentflurry secret`, or run `contentflurry deploy`.";
const weakSecrets =
  /^(changeme|change-me|secret|password|test|example|contentflurry|your[-_ ]?secret.*|x+|0+)$/i;

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j] as number;
      row[j] = Math.min(
        cur + 1,
        (row[j - 1] as number) + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = cur;
    }
  }
  return row[b.length] as number;
}

/**
 * The checks that stop a live site from starting in a state that's unsafe or quietly broken:
 * a missing or guessable secret, no public address, an address without HTTPS, data kept in a
 * folder a redeploy may wipe, and misspelled setting names (which otherwise fail silently).
 */
export function checkEnv(
  source: Record<string, string | undefined>,
  options: { production: boolean },
): EnvProblem[] {
  const problems: EnvProblem[] = [];
  const level = options.production ? "error" : "warn";
  const secret = source.CONTENTFLURRY_SECRET;
  if (!secret) {
    if (options.production)
      problems.push({
        level,
        name: "CONTENTFLURRY_SECRET",
        problem:
          "isn't set. Sign-in links, sessions and previews are signed with it, so a live site needs one that stays the same across restarts.",
        fix: `Set it to a long random value in your host's environment settings. ${generate}`,
      });
  } else if (secret.length < 32 || weakSecrets.test(secret) || new Set(secret).size < 8) {
    problems.push({
      level,
      name: "CONTENTFLURRY_SECRET",
      problem: "is too short or easy to guess. Anyone who guesses it can sign in as you.",
      fix: `Use at least 32 random characters. ${generate}`,
    });
  }

  const url = source.CONTENTFLURRY_PUBLIC_URL;
  if (!url) {
    if (options.production)
      problems.push({
        level,
        name: "CONTENTFLURRY_PUBLIC_URL",
        problem:
          "isn't set. Passkeys, invite links and feeds need the site's real address, which a host's proxy hides.",
        fix: "Set it to the address people visit, such as https://example.com.",
      });
  } else if (URL.canParse(url)) {
    const parsed = new URL(url);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname);
    if (parsed.protocol !== "https:" && !local) {
      problems.push({
        level,
        name: "CONTENTFLURRY_PUBLIC_URL",
        problem:
          "doesn't use HTTPS. Passkeys only work over HTTPS, and sign-in cookies would travel unencrypted.",
        fix: `Use https://${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}, and turn on HTTPS (SSL) at your host.`,
      });
    }
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
      problems.push({
        level: "warn",
        name: "CONTENTFLURRY_PUBLIC_URL",
        problem:
          "has a path, query or #. ContentFlurry expects the site at the root of its address.",
        fix: `Use ${parsed.origin}.`,
      });
    }
  }

  const dataDir = source.CONTENTFLURRY_DATA_DIR;
  if (options.production && (!dataDir || !isAbsolute(dataDir))) {
    problems.push({
      level: "warn",
      name: "CONTENTFLURRY_DATA_DIR",
      problem: `is ${dataDir ? `a relative path (${dataDir})` : "not set, so data goes in ./data next to the code"}. Many hosts replace the code folder on every deploy, which would delete your content and backups.`,
      fix: "Set it to a full path outside the deployed code, such as /home/you/site-data.",
    });
  }

  for (const key of Object.keys(source)) {
    if ((knownEnv as readonly string[]).includes(key)) continue;
    const near = knownEnv.find((k) => distance(key.toUpperCase(), k) <= 3);
    if (key.startsWith("CONTENTFLURRY_") || near) {
      problems.push({
        level: "warn",
        name: key,
        problem: "isn't a setting ContentFlurry knows, so it's ignored.",
        fix: near ? `Did you mean ${near}?` : `The settings are ${knownEnv.join(", ")}.`,
      });
    }
  }
  return problems;
}
