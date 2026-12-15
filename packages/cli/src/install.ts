import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { packageIn } from "./versions.ts";

const maxMs = 10 * 60_000;
const npmjs = "https://registry.npmjs.org/";

/** Why an install didn't work, in words for the owner, with npm's own for the log. */
export class InstallError extends Error {
  readonly output: string;
  constructor(message: string, output = "") {
    super(message);
    this.output = output;
  }
}

/** npm comes with Node.js. Its own file is run directly, so no shell is involved. */
function npmCli(): string | null {
  const bin = dirname(process.execPath);
  const places = [
    join(bin, "../lib/node_modules/npm/bin/npm-cli.js"),
    join(bin, "node_modules/npm/bin/npm-cli.js"),
  ];
  const onPath = (process.env.PATH ?? "")
    .split(process.platform === "win32" ? ";" : ":")
    .flatMap((p) =>
      p
        ? [
            join(p, "../lib/node_modules/npm/bin/npm-cli.js"),
            join(p, "node_modules/npm/bin/npm-cli.js"),
          ]
        : [],
    );
  return [...places, ...onPath].find((p) => existsSync(p)) ?? null;
}

/**
 * Put one exact version of ContentFlurry from npm in an empty folder of its own. No package gets to
 * run anything while it's installed, and npm checks each file against the registry's checksum.
 */
export async function installVersion(
  dir: string,
  version: string,
  registry = npmjs,
): Promise<void> {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version))
    throw new InstallError("That isn't a version number");
  const cli = npmCli();
  if (!cli) throw new InstallError("npm, which comes with Node.js, wasn't found on this server");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ private: true, dependencies: { contentflurry: version } })}\n`,
  );
  const args = [
    "install",
    "--ignore-scripts",
    "--omit=dev",
    "--no-audit",
    "--no-fund",
    "--workspaces=false",
    `--registry=${registry}`,
  ];
  // The site's own settings, its secret among them, are none of npm's business.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("CONTENTFLURRY_")),
  );
  let output = "";
  const code = await new Promise<number | null>((done, failed) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: dir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: maxMs,
    });
    const keep = (text: Buffer) => {
      output = (output + text.toString()).slice(-4000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", failed);
    child.on("close", done);
  });
  if (code !== 0) {
    const why = /ENOSPC/.test(output)
      ? "The server's disk is full"
      : /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ECONNRESET/.test(output)
        ? "npm couldn't be reached. The server may be offline, or may not be allowed to open registry.npmjs.org"
        : code === null
          ? "Downloading took too long"
          : "npm couldn't install it. Errors has the details";
    throw new InstallError(why, output);
  }
  const got = JSON.parse(readFileSync(join(packageIn(dir), "package.json"), "utf8")) as {
    version?: string;
  };
  if (got.version !== version)
    throw new InstallError(`npm installed ${got.version} instead of ${version}`, output);
}
