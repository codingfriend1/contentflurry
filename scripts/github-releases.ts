// Makes a GitHub release for each version that's on npm and doesn't have one yet, with the notes
// from `releases` in packages/cli/package.json, so people who follow the repository hear about
// updates and security fixes. Each tag points at the first commit on main with that version.
// CI runs it with GITHUB_TOKEN and GITHUB_REPOSITORY; `--dry-run` only says what it would make.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { npmjs, say } from "./local-npm.ts";

interface Release {
  version: string;
  changes: string[];
  security?: boolean;
}

const dryRun = process.argv.includes("--dry-run");
const repo = process.env.GITHUB_REPOSITORY ?? "codingfriend1/contentflurry";
const token = process.env.GITHUB_TOKEN;
if (!dryRun && !token) throw new Error("Set GITHUB_TOKEN, or pass --dry-run");

const file = "packages/cli/package.json";
const { releases } = JSON.parse(readFileSync(file, "utf8")) as { releases: Release[] };

/** The first commit on this branch whose package.json has each version, oldest first. */
const firstCommits = new Map<string, string>();
const commits = execFileSync("git", ["log", "--reverse", "--format=%H", "--", file], {
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean);
for (const commit of commits) {
  const at = JSON.parse(
    execFileSync("git", ["show", `${commit}:${file}`], { encoding: "utf8" }),
  ) as {
    version: string;
  };
  if (!firstCommits.has(at.version)) firstCommits.set(at.version, commit);
}

const onNpm = new Set(
  Object.keys(
    ((await (await fetch(`${npmjs}/contentflurry`)).json()) as { versions: object }).versions,
  ),
);

const github = (path: string, init: RequestInit = {}) =>
  fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...init.headers,
    },
  });

const notes = (release: Release) =>
  [
    ...(release.security ? ["**This version fixes security problems. Please update.**", ""] : []),
    ...release.changes.map((change) => `- ${change}`),
    "",
    `Update from your site's admin, under **Site health → Updates**, or run \`npm install --save-exact contentflurry@${release.version}\` in its folder.`,
  ].join("\n");

const newestFirst = releases.filter((r) => onNpm.has(r.version) && firstCommits.has(r.version));
for (const release of [...newestFirst].reverse()) {
  const tag = `v${release.version}`;
  if (token && (await github(`/releases/tags/${tag}`)).ok) continue;
  const latest = release === newestFirst[0];
  if (dryRun) {
    say(
      `Would make ${tag} at ${firstCommits.get(release.version)?.slice(0, 7)}${latest ? " (latest)" : ""}`,
    );
    continue;
  }
  const answer = await github("/releases", {
    method: "POST",
    body: JSON.stringify({
      tag_name: tag,
      target_commitish: firstCommits.get(release.version),
      name: `ContentFlurry ${release.version}`,
      body: notes(release),
      make_latest: latest ? "true" : "false",
    }),
  });
  if (!answer.ok) throw new Error(`GitHub refused ${tag}: ${answer.status} ${await answer.text()}`);
  say(`Made ${tag}`);
}
