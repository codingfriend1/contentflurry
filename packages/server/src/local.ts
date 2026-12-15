// For running a site on the owner's own computer.
import { spawn } from "node:child_process";
import { createServer } from "node:net";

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
