import "./small-heap.ts";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stdout } from "node:process";
import { pathToFileURL } from "node:url";
import {
  createLoginLink,
  likeAnswers,
  ownerPrincipal,
  suggestedFields,
  suggestedTypes,
} from "@contentflurry/admin";
import {
  ContentFlurryError,
  checkEnv,
  createLogger,
  isContentFlurryError,
  logFormatFor,
  readEnv,
} from "@contentflurry/core";
import { importWordPress, readWordPress } from "@contentflurry/import-wordpress";
import { createSite, findPort, openInBrowser } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import { withAnswers } from "./ask.ts";
import { type Ask, runDeploy } from "./deploy.ts";
import { runDoctor } from "./doctor.ts";
import { exportSite } from "./export.ts";
import { keepSite, openWith } from "./keeper.ts";
import { t } from "./messages.ts";
import { newPlugin, testPlugins } from "./plugin.ts";
import { runRecover } from "./recover.ts";
import { editorSettings } from "./site-files.ts";
import { stopMs, stopServing } from "./stopping.ts";
import { copyThemeFile, newTheme } from "./theme.ts";
import { testTheme } from "./theme-test.ts";
import { leftOut, typesName, writeTypes } from "./types.ts";
import { newerInstalled, settleVersions } from "./versions.ts";

export { compareVersions, runDoctor } from "./doctor.ts";
export { type ExportReport, exportSite } from "./export.ts";
export type { OpenSite } from "./keeper.ts";

// The installed package's own version. It's the same file in this repository and on npm.
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

/** How an older version that installed this one opens the site with it (D-099). */
export const openSite = openWith(version);

/** The site folder each command works on, as it was typed. */
function siteFolder(argv: string[]): string {
  if (["new", "plugin", "theme"].includes(argv[0] ?? "")) return madeArgs(argv).siteDir;
  const outAt = argv.indexOf("--out");
  const plain = argv.slice(1).filter((a, i) => !a.startsWith("--") && (outAt < 0 || i !== outAt));
  return (["import", "export"].includes(argv[0] ?? "") ? plain[1] : plain[0]) ?? ".";
}

/** `new plugin <name> [site-folder]`, `theme copy <file> [site-folder]` and the like. */
function madeArgs(argv: string[]) {
  const [command, action = "", ...rest] = argv.filter((a) => !a.startsWith("--"));
  // The one that takes no name.
  const [name = "", siteDir = "."] =
    command === "theme" && action === "test" ? ["", ...rest] : rest;
  return { action, name, siteDir };
}

/** Commands that open the site's data, so they have to run as the version that data belongs to. */
const withData = new Set([
  "dev",
  "start",
  "doctor",
  "types",
  "setup-link",
  "export",
  "import",
  "plugin",
  "theme",
]);

const label = { pass: "checkPassed", warn: "checkWarned", fail: "checkFailed" } as const;

export async function main(
  argv: string[],
  env: Record<string, string | undefined>,
  nodeVersion: string,
  out: (line: string) => void = (l) => stdout.write(`${l}\n`),
  ask?: Ask,
  /** Set when an older version, the one in the site's folder, passes a command on to this one. */
  passedOn = false,
): Promise<number> {
  const [command = "help"] = argv;
  // Flags such as --production can come anywhere; the site folder is the first plain argument.
  const siteDir = argv.slice(1).find((a) => !a.startsWith("--")) ?? ".";
  try {
    if (withData.has(command) && !passedOn) {
      const folder = siteFolder(argv);
      const dataDir = resolve(folder, env.CONTENTFLURRY_DATA_DIR ?? "./data");
      if (command === "start" || command === "dev") await settleVersions(dataDir, version);
      const newer = newerInstalled(dataDir, version);
      if (newer) {
        const next = (await import(pathToFileURL(newer).href)) as { main: typeof main };
        return await next.main(argv, env, nodeVersion, out, ask, true);
      }
    }
    switch (command) {
      case "deploy": {
        return await withAnswers(ask, (read) => runDeploy(siteDir, read, out));
      }
      case "recover":
        return await withAnswers(ask, (read) => runRecover(siteDir, env, read, out));
      case "secret":
        // 32 random bytes: what CONTENTFLURRY_SECRET should hold. Printed only to the person's own terminal.
        out(randomBytes(32).toString("base64url"));
        return 0;
      case "help":
      case "--help":
      case "-h":
        out(t("help"));
        return 0;
      case "new": {
        const { action, name, siteDir: folder } = madeArgs(argv);
        if (action === "plugin") newPlugin(folder, name, out);
        else if (action === "theme") newTheme(folder, name || "starter", out);
        else throw new ContentFlurryError("CF-CLI001", { command: `new ${action}`.trim() });
        return 0;
      }
      case "theme": {
        const { action, name, siteDir: folder } = madeArgs(argv);
        if (action === "test") return await testTheme(folder, out);
        if (action !== "copy")
          throw new ContentFlurryError("CF-CLI001", { command: `theme ${action}`.trim() });
        await copyThemeFile(folder, name, out);
        return 0;
      }
      case "plugin": {
        const { action, name, siteDir: folder } = madeArgs(argv);
        if (action !== "test")
          throw new ContentFlurryError("CF-CLI001", { command: `plugin ${action}`.trim() });
        return await testPlugins(folder, name, out);
      }
      case "doctor": {
        const { checks } = await runDoctor(siteDir, env, nodeVersion, {
          production: argv.includes("--production"),
        });
        for (const c of checks) {
          out(`[${t(label[c.status])}] ${c.name}: ${c.detail}`);
          if (c.fix) out(`    ${t("fixLabel")}: ${c.fix}`);
        }
        const failed = checks.filter((c) => c.status === "fail").length;
        out(failed ? t("doctorProblems", { count: failed }) : t("doctorAllGood"));
        return failed ? 1 : 0;
      }
      case "dev": {
        const parsed = readEnv(env);
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const { site, fetch } = await keepSite({
          siteDir,
          env: parsed,
          log,
          version,
          showErrors: true,
          onFolderChange: (change) => {
            if (change.kind === "used") out(t("pluginUsed", { name: change.name }));
            else if (change.kind === "waiting") out(t("pluginWaiting", { name: change.name }));
            else if (change.kind === "version") out(t("pluginVersion", { name: change.name }));
            else if (change.kind === "theme") out(t("themeUsed"));
            else if (change.kind === "themeVersion") out(t("themeVersion"));
            else
              out(`${change.message}\n    ${t("fixLabel")}: ${change.fix}\n    ${t("pluginKept")}`);
          },
        });
        // Another site may already be running here. A port someone asked for is used as it is.
        const asked = env.CONTENTFLURRY_PORT || env.PORT;
        const port = asked ? parsed.port : await findPort(parsed.port);
        await new Promise<void>((ready) => {
          serve({ fetch, port, hostname: "127.0.0.1" }, () => ready());
        });
        if (existsSync(join(siteDir, typesName))) writeTypes(siteDir, site.broker.types);
        const url = `http://localhost:${port}`;
        out(t("devRunning", { url }));
        // The terminal is the owner's own, so printing a one-time sign-in link here is fine.
        const setup = !site.broker.passkeys.find(site.broker.principal(ownerPrincipal)).length;
        const link = `${createLoginLink(site.secret, url)}${setup ? `&next=${encodeURIComponent("/admin/welcome")}` : ""}`;
        out(t("devAdmin", { link }));
        if (argv.includes("--open")) openInBrowser(link);
        if (setup) out(t("devSetup"));
        // Keep running until the process is stopped.
        await new Promise(() => {});
        return 0;
      }
      case "start": {
        // A live site refuses to start with settings that are unsafe (no secret, a guessable one,
        // no HTTPS address), so a deploy mistake stops here instead of going live.
        const problems = checkEnv(env, { production: true });
        for (const p of problems)
          out(
            t("envProblem", { level: p.level, name: p.name, problem: p.problem }) +
              `\n    ${t("fixLabel")}: ${p.fix}`,
          );
        if (problems.some((p) => p.level === "error")) {
          out(t("envStop"));
          return 1;
        }
        // Production: listens where the host says (CONTENTFLURRY_HOST, PORT) and never prints a
        // sign-in link, since a host's logs can be read by others. Use setup-link for that.
        const parsed = readEnv(env);
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const { site, fetch, finish, close } = await keepSite({
          siteDir,
          env: parsed,
          log,
          version,
        });
        const server = await new Promise<ReturnType<typeof serve>>((ready) => {
          const s = serve({ fetch, port: parsed.port, hostname: parsed.host }, () => ready(s));
        });
        out(
          t("startRunning", {
            address: `http://${parsed.host}:${parsed.port}`,
            url: site.publicUrl ?? t("startNoUrl"),
          }),
        );
        // Hosts stop apps with SIGTERM when they redeploy. A second signal stops it at once.
        await new Promise<void>((stop) => {
          process.once("SIGTERM", () => stop());
          process.once("SIGINT", () => stop());
        });
        await Promise.all([stopServing(server), finish(stopMs)]);
        close();
        return 0;
      }
      case "setup-link": {
        // The owner's way back in without Claude, for example after losing every passkey. Anyone
        // who can run this already controls the site's files, so it's safe to print here.
        const parsed = readEnv(env);
        // A site whose secret is only in its host's settings: a new one made here would sign a link
        // the site turns away.
        const data = resolve(siteDir, parsed.dataDir);
        if (
          !parsed.secret &&
          existsSync(join(data, "site.db")) &&
          !existsSync(join(data, "secret.key"))
        )
          throw new ContentFlurryError("CF-CLI008", { dir: data });
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const site = await createSite(siteDir, parsed, log);
        const base = site.publicUrl ?? `http://localhost:${parsed.port}`;
        const link = `${createLoginLink(site.secret, base.replace(/\/$/, ""))}&next=${encodeURIComponent("/admin/welcome")}`;
        out(t("setupLink", { link }));
        return 0;
      }
      case "types": {
        const parsed = readEnv(env);
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const site = await createSite(siteDir, parsed, log);
        writeTypes(siteDir, site.broker.types);
        editorSettings(siteDir);
        out(t("typesDone", { file: typesName }));
        if (leftOut(siteDir)) out(t("typesLeftOut", { file: typesName }));
        return 0;
      }
      case "export": {
        const outAt = argv.indexOf("--out");
        const outDir = outAt > 0 ? argv[outAt + 1] : undefined;
        const [, url, folder = "."] = argv.filter(
          (a, i) => !a.startsWith("--") && (outAt < 0 || i !== outAt + 1),
        );
        if (!url) {
          out(t("exportNeedsUrl"));
          return 1;
        }
        const parsed = readEnv(env);
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const report = await exportSite(folder, outDir ?? `${folder}/dist`, url, parsed, log);
        out(t("exportDone", { ...report }));
        return 0;
      }
      case "import": {
        const given = argv.slice(1).filter((a) => !a.startsWith("--"));
        // Export files, or else the site's address. What's left is this site's folder.
        const files = given.filter((a) => /\.xml$/i.test(a) && !/^https?:/i.test(a));
        const rest = given.filter((a) => !files.includes(a));
        const url = files.length ? undefined : rest.shift();
        const [folder = "."] = rest;
        if (!url && !files.length) {
          out(t("importNeedsUrl"));
          return 1;
        }
        const missing = files.find((file) => !existsSync(file));
        if (missing) {
          out(t("importNoFile", { file: missing }));
          return 1;
        }
        const parsed = readEnv(env);
        const log = createLogger({
          level: parsed.logLevel,
          ...logFormatFor(env, process.stderr.isTTY === true),
        });
        const site = await createSite(folder, parsed, log);
        const owner = site.broker.principal(ownerPrincipal);
        out(t(url ? "importReadingSite" : "importReadingFile"));
        const old = await readWordPress(
          site.broker,
          owner,
          url ?? files.map((name) => ({ name, bytes: new Uint8Array(readFileSync(name)) })),
        );
        // What the admin's import suggests, so both give the same site.
        const types = suggestedTypes(site.broker, old);
        const presses = likeAnswers(site.plugins.find().map(({ plugin }) => plugin.info));
        const fields = suggestedFields(site.broker, old, types, presses);
        for (const kind of old.kinds) {
          const to = types.get(kind.type);
          out(
            t("importKind", {
              what: kind.label,
              to: !to
                ? t("importBehind")
                : "into" in to
                  ? to.into
                  : t("importNewType", { name: to.add }),
            }),
          );
        }
        if (fields.size)
          out(
            t("importFields", {
              fields: [...fields.keys()].join(", "),
            }),
          );
        const report = await importWordPress(site.broker, owner, old, {
          types,
          fields,
          ...{
            publish: !argv.includes("--drafts"),
            comments: !argv.includes("--no-comments"),
            addresses: !argv.includes("--no-addresses"),
            images: !argv.includes("--no-images"),
            log,
            progress: out,
          },
        });
        const n = (k: keyof typeof report.counts) => report.counts[k].created;
        out(
          t("importDone", {
            posts: n("posts"),
            pages: n("pages"),
            categories: n("categories"),
            tags: n("tags"),
            comments: n("comments"),
            images: n("images"),
            published: report.published,
            redirects: report.redirects,
          }),
        );
        for (const [type, n] of Object.entries(report.others)) {
          const { one, many } = site.broker.kinds.called(type);
          out(
            t("importOthers", {
              what: `${n.created} ${(n.created === 1 ? one : many).toLowerCase()}`,
            }),
          );
        }
        for (const note of [...report.steps.map((step) => step.says), ...report.notes])
          out(t("importNote", { note }));
        return 0;
      }
      default:
        throw new ContentFlurryError("CF-CLI001", { command });
    }
  } catch (err) {
    if (!isContentFlurryError(err)) throw err;
    out(`${err.code}: ${err.message}`);
    out(`    ${t("fixLabel")}: ${err.fix}`);
    return 1;
  }
}
