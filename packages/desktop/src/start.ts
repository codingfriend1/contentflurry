import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { configFileName, createLogger, logFormatFor, readEnv } from "@contentflurry/core";
import { createMcpServer } from "@contentflurry/mcp";
import { createSite, desktopAgentId } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** Plain JSON-like config so a non-coder's site folder needs no imports or packages. */
const starterConfig = `// Your ContentFlurry site. Claude can add content types here when you ask for them.
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  types: {},
};
`;

export function defaultSiteDir(): string {
  return join(homedir(), "Documents", "ContentFlurry");
}

/** Make sure the site folder exists and has a config. Returns true when it was just created. */
export function prepareSiteDir(dir: string): boolean {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, configFileName);
  if (existsSync(file)) return false;
  writeFileSync(file, starterConfig);
  return true;
}

async function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const probe = createServer()
      .once("error", () => done(false))
      .once("listening", () => probe.close(() => done(true)))
      .listen(port, "127.0.0.1");
  });
}

export async function findPort(preferred: number, tries = 20): Promise<number> {
  for (let p = preferred; p < preferred + tries; p++) if (await portIsFree(p)) return p;
  throw new Error(`No free port between ${preferred} and ${preferred + tries - 1}`);
}

/** Open a URL in the person's default browser. No shell: the URL is passed as one argument. */
export function openInBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  spawn(cmd as string, args as string[], { stdio: "ignore", detached: true }).unref();
}

/**
 * Entry point for the Claude desktop extension: serve the site on localhost and talk MCP over
 * the given transport (stdio in the extension). Logs go to stderr; stdout belongs to MCP.
 */
export async function startDesktop(
  env: Record<string, string | undefined>,
  transport: Transport,
  open: (url: string) => void = openInBrowser,
) {
  const siteDir = resolve(env.CONTENTFLURRY_SITE_DIR || defaultSiteDir());
  const created = prepareSiteDir(siteDir);
  const parsed = readEnv({
    ...env,
    CONTENTFLURRY_DATA_DIR: env.CONTENTFLURRY_DATA_DIR ?? join(siteDir, "data"),
  });
  const log = createLogger({
    level: parsed.logLevel,
    ...logFormatFor(env, process.stderr.isTTY === true),
  });
  const site = await createSite(siteDir, parsed, log);
  const port = await findPort(parsed.port);
  const siteUrl = `http://localhost:${port}`;
  const http = serve({ fetch: site.app.fetch, port, hostname: "127.0.0.1" });
  log.info("ContentFlurry site running", { siteUrl, siteDir, created });

  // Whoever runs this computer's copy of the site is its owner, so that's who Claude works for here.
  site.broker.principal(ownerPrincipal);
  const agent = {
    id: desktopAgentId,
    kind: "agent",
    name: "Claude (desktop app)",
    for: { id: ownerPrincipal.id },
  } as const;
  const mcp = createMcpServer({
    broker: site.broker,
    siteUrl,
    secret: site.secret,
    agent,
    themes: site.themes,
    plugins: site.pluginVersions,
    log,
    // The sign-in link goes straight to the browser; the model never sees it.
    openAdmin: async (page) => {
      const path = page === "home" ? "/admin" : `/admin/${page}`;
      if (!site.broker.mayOpenAdmin(site.broker.principal(agent))) {
        open(`${siteUrl}${path}`);
        return `Opened ${siteUrl}${path} in the owner's browser. They may need to sign in with their passkey: opening it already signed in is switched off for you.`;
      }
      open(createLoginLink(site.secret, siteUrl, Date.now(), path, "agent"));
      return `Opened ${siteUrl}${path} in the owner's browser.`;
    },
  });
  await mcp.connect(transport);
  return {
    siteUrl,
    siteDir,
    close: async () => {
      await mcp.close();
      http.close();
    },
  };
}
