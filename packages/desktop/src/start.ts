import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import {
  ContentFlurryError,
  configFileName,
  createLogger,
  logFormatFor,
  maxMediaBytes,
  readEnv,
} from "@contentflurry/core";
import { createSite, desktopAgentId, findPort, openInBrowser } from "@contentflurry/server";
import { serve } from "@hono/node-server";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { createMcpServer } from "./mcp-server.ts";

/** Plain JSON-like config so a non-coder's site folder needs no imports or packages. */
const starterConfig = `// Your ContentFlurry site. Claude can add content types here when you ask for them.
export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-editorial",
  plugins: [],
  content: {},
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

/** An image or PDF on this computer. Whether it really is one is checked from its bytes when it's added. */
async function readPicture(path: string) {
  const full = path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  const filename = basename(full);
  // Windows sends a sign-in along when it opens a file on another computer.
  const found =
    isAbsolute(full) && !/^[\\/]{2}/.test(full) ? await stat(full).catch(() => null) : null;
  if (!found?.isFile()) throw new ContentFlurryError("CF-MED007", { filename });
  if (found.size > maxMediaBytes)
    throw new ContentFlurryError("CF-MED002", {
      filename,
      size: (found.size / 1024 / 1024).toFixed(1),
      max: String(maxMediaBytes / 1024 / 1024),
    });
  return { bytes: new Uint8Array(await readFile(full)), filename };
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
    blocks: () => site.renderer.theme.blocks,
    plugins: site.pluginVersions,
    readPicture,
    log,
    // The sign-in link goes straight to the browser; the model never sees it.
    openAdmin: async (page) => {
      const path = page === "home" ? "/admin" : `/admin/${page}`;
      if (!site.broker.agents.mayOpenAdmin(site.broker.principal(agent))) {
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
