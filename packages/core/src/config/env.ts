import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { LogLevel } from "../log/logger.ts";

export interface Env {
  secret: string | undefined;
  dataDir: string;
  publicUrl: string | undefined;
  port: number;
  /** Where `start` listens: 127.0.0.1 by default; hosts that proxy to the app usually need 0.0.0.0. */
  host: string;
  logLevel: LogLevel;
  /** How many proxies with a public address, such as a CDN, stand between visitors and the site. */
  proxies?: number;
}

const logLevels: readonly LogLevel[] = ["debug", "info", "warn", "error"];

export function readEnv(source: Record<string, string | undefined>): Env {
  // Most hosts (Hostinger, Render, Railway, Heroku-style) give the port in PORT.
  const port = Number(source.CONTENTFLURRY_PORT ?? source.PORT ?? "4321");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ContentFlurryError("CF-ENV001", {
      name: "CONTENTFLURRY_PORT",
      reason: "must be a whole number from 1 to 65535",
    });
  }
  const logLevel = (source.CONTENTFLURRY_LOG_LEVEL ?? "info") as LogLevel;
  if (!logLevels.includes(logLevel)) {
    throw new ContentFlurryError("CF-ENV001", {
      name: "CONTENTFLURRY_LOG_LEVEL",
      reason: `must be one of ${logLevels.join(", ")}`,
    });
  }
  const logFormat = source.CONTENTFLURRY_LOG_FORMAT;
  if (logFormat !== undefined && logFormat !== "json" && logFormat !== "pretty") {
    throw new ContentFlurryError("CF-ENV001", {
      name: "CONTENTFLURRY_LOG_FORMAT",
      reason:
        "must be json (one object per line, for log collectors) or pretty (for reading in a terminal)",
    });
  }
  const proxies = Number(source.CONTENTFLURRY_PROXIES || "0");
  if (!Number.isInteger(proxies) || proxies < 0 || proxies > 10) {
    throw new ContentFlurryError("CF-ENV001", {
      name: "CONTENTFLURRY_PROXIES",
      reason: "must be a whole number from 0 to 10",
    });
  }
  const publicUrl = source.CONTENTFLURRY_PUBLIC_URL;
  if (publicUrl !== undefined && !URL.canParse(publicUrl)) {
    throw new ContentFlurryError("CF-ENV001", {
      name: "CONTENTFLURRY_PUBLIC_URL",
      reason: "must be a full URL like https://example.com",
    });
  }
  return {
    secret: source.CONTENTFLURRY_SECRET,
    dataDir: source.CONTENTFLURRY_DATA_DIR ?? "./data",
    publicUrl,
    port,
    host: source.CONTENTFLURRY_HOST ?? "127.0.0.1",
    logLevel,
    proxies,
  };
}
