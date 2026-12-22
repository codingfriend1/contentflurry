import { type PluginAsk, type Risk, riskOfAll, worstFirst } from "@contentflurry/plugins";
import { html } from "hono/html";
import type { Html } from "./html.ts";

const called: Record<Risk, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

/** Three bars and a word, so it doesn't take seeing colors to read it. */
export const riskLevel = (risk: Risk): Html =>
  html`<span class="risk ${risk}"><span class="risk-bars" aria-hidden="true"><i></i><i></i><i></i></span>${called[risk]}</span>`;

const meant: Record<Risk, string> = {
  low: "It only works with what's public or its own.",
  medium: "Check the points marked medium. The harm they could do is limited, or can be undone.",
  high: "Some of what it could do can't be undone. Add it only if you trust who made it.",
};

/**
 * What a plugin may do, the riskiest first. Why something is a high risk shows at once, and the rest is
 * one press away, so nobody has to read everything to find what matters.
 */
export const askList = (asks: readonly PluginAsk[], fresh: readonly string[] = []): Html =>
  html`<ul class="asks">${worstFirst(asks).map(
    (a) =>
      html`<li>${riskLevel(a.risk)}<div><span>${a.words}${fresh.includes(a.permission) ? html` <em>(new)</em>` : ""}</span>${
        a.risk === "high"
          ? html`<p class="ask-why">${a.why}</p>`
          : html`<details><summary>Why ${a.risk}?</summary><p class="ask-why">${a.why}</p></details>`
      }</div></li>`,
  )}</ul>`;

/** The whole plugin in a line, above the list. */
export const riskSummary = (asks: readonly PluginAsk[]): Html => {
  const risk = riskOfAll(asks);
  return html`<div class="risk-summary ${risk}">${riskLevel(risk)}<p>${meant[risk]} <span class="muted">The level says what it
    could do if its code were bad, not that it is.</span></p>
    </div>`;
};

/** What to ask before a plugin with a high risk is allowed, or nothing for any other. */
export const askFirst = (label: string, asks: readonly PluginAsk[]): string => {
  const worst = asks.filter((a) => a.risk === "high");
  return worst.length
    ? `${label} is a high risk. It could: ${worst.map((a) => `${a.words.charAt(0).toLowerCase()}${a.words.slice(1)}`).join("; ")}. Do you trust who made it?`
    : "";
};
