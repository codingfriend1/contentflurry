import {
  errorFields,
  isContentFlurryError,
  type Logger,
  redactText,
  toProblem,
} from "@contentflurry/core";
import { newReference, type Problem, problemFor } from "@contentflurry/errors";
import type { Context, Hono } from "hono";
import { loggedPath } from "./access-log.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Whether the caller wants data (a script or an API client) rather than a page. */
function wantsJson(c: Context): boolean {
  if (/^\/api\//.test(new URL(c.req.url).pathname)) return true;
  const accept = c.req.header("accept") ?? "";
  return /json/.test(accept) && !/text\/html/.test(accept);
}

/** A complete, self-contained error page: no theme, scripts or outside requests, so it always works. */
function problemPage(problem: Problem): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${esc(problem.title)}</title>
<style>
  :root { color-scheme: light dark; --fg:#1f2421; --muted:#5d655f; --bg:#f6f4ef; --card:#fff; --line:#e3ded3; --accent:#2f6f5e; }
  @media (prefers-color-scheme: dark) { :root { --fg:#eceae4; --muted:#a4aaa4; --bg:#161816; --card:#1f221f; --line:#323631; --accent:#7cc2ab; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:1.5rem; background:var(--bg); color:var(--fg); font:16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width:32rem; width:100%; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:2rem 2rem 1.6rem; }
  .status { margin:0 0 .4rem; font-size:.8rem; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--accent); }
  h1 { margin:0 0 .6rem; font-size:1.45rem; line-height:1.25; }
  p { margin:0 0 .9rem; }
  .meta { color:var(--muted); font-size:.85rem; }
  a { color:var(--accent); font-weight:600; }
</style>
</head>
<body>
<main role="alert">
  <p class="status">Error ${problem.status}</p>
  <h1>${esc(problem.title)}</h1>
  <p>${esc(problem.detail)}</p>
  ${problem.fix ? `<p>${esc(problem.fix)}</p>` : ""}
  ${problem.code || problem.reference ? `<p class="meta">${problem.code ? `Code ${esc(problem.code)}` : ""}${problem.code && problem.reference ? " · " : ""}${problem.reference ? `Reference ${esc(problem.reference)}` : ""}</p>` : ""}
  <p><a href="/">Go to the home page</a></p>
</main>
</body>
</html>`;
}

/** Answer with a problem: `application/problem+json` for scripts, a page for people. */
export function sendProblem(c: Context, problem: Problem): Response {
  const headers = { "Cache-Control": "no-store" };
  if (wantsJson(c)) {
    return c.body(JSON.stringify(problem), problem.status as 400, {
      ...headers,
      "Content-Type": "application/problem+json",
    });
  }
  return c.html(problemPage(problem), problem.status as 400, headers);
}

/**
 * Whether this caller may see an error's stack: only while developing (`contentflurry dev`), and
 * only from the same computer. A proxy or tunnel in front of it means someone else may be looking.
 */
export function mayShowDetails(c: Context, showErrors: boolean): boolean {
  if (!showErrors || process.env.NODE_ENV === "production") return false;
  if (
    ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip", "via"].some((h) =>
      c.req.header(h),
    )
  )
    return false;
  const host = (c.req.header("host") ?? new URL(c.req.url).host).replace(/:\d+$/, "");
  return ["localhost", "127.0.0.1", "[::1]"].includes(host);
}

/** The full error, for the person building the site. Secrets are hidden here as they are in the log. */
export function developerPage(c: Context, err: unknown): Response {
  const { error, stack } = errorFields(err);
  const headers = { "Cache-Control": "no-store" };
  if (wantsJson(c)) {
    return c.body(
      JSON.stringify({
        ...toProblem(err),
        status: 500,
        detail: redactText(error),
        stack: redactText(stack ?? ""),
      }),
      500,
      { ...headers, "Content-Type": "application/problem+json" },
    );
  }
  return c.html(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Error: ${esc(redactText(error))}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin:0; padding:2rem 1.5rem; font:16px/1.55 system-ui, sans-serif; }
  main { max-width:70rem; margin:0 auto; }
  h1 { font-size:1.3rem; overflow-wrap:anywhere; }
  pre { padding:1rem; border:1px solid #8886; border-radius:8px; overflow:auto; font-size:.85rem; line-height:1.6; }
</style>
</head>
<body>
<main>
  <h1>${esc(redactText(error))}</h1>
  <pre>${esc(redactText(stack ?? ""))}</pre>
  <p>You see this because the site is running with <code>contentflurry dev</code> on this computer. Visitors to a live site only see a short message and a reference.</p>
</main>
</body>
</html>`,
    500,
    headers,
  );
}

/**
 * Every error the app doesn't handle itself ends here. Known errors say what to fix; anything else
 * is logged in full under a reference and answered with only that reference, never its message or
 * stack, so nothing about the server leaks.
 */
export function handleErrors(
  app: Hono,
  log: Logger,
  showErrors = false,
  problemOf?: (c: Context, err: unknown) => Problem | undefined,
): void {
  app.onError((err, c) => {
    if (isContentFlurryError(err)) return sendProblem(c, problemOf?.(c, err) ?? toProblem(err));
    const reference = newReference();
    log.error("Unexpected error", {
      event: "http.error",
      reference,
      requestId: c.get("requestId" as never),
      method: c.req.method,
      path: loggedPath(c),
      ...errorFields(err),
    });
    if (mayShowDetails(c, showErrors)) return developerPage(c, err);
    return sendProblem(c, toProblem(err, reference));
  });
  app.notFound((c) => sendProblem(c, problemFor(404)));
}
