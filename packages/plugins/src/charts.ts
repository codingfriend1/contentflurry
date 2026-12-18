// Charts on a plugin's admin page. The plugin describes one with numbers and words, and core draws
// it here as SVG, so a page of charts needs no script and no plugin code reaches the admin. Each
// chart also has its numbers as a table, for screen readers and for anyone who wants them exact.

import { escapeHtml } from "@contentflurry/render";

const most = { points: 1000, series: 6, bars: 50, trend: 400, parts: 6 };

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const text = (v: unknown, max = 120): string => String(v ?? "").slice(0, max);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const record = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const shown = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 1 });
const e = escapeHtml;

/** A round number at or above `n`, for the top of an axis. */
function ceiling(n: number): number {
  if (n <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 2.5, 5, 10].find((m) => m * step >= n) ?? 10) * step;
}

function numbers(caption: string, head: string[], rows: (string | number)[][]): string {
  return `<details class="cf-chart-numbers"><summary>Numbers</summary><table><caption class="visually-hidden">${e(caption)}</caption><thead><tr>${head.map((h) => `<th scope="col">${e(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr>${r.map((c, i) => (i ? `<td>${e(typeof c === "number" ? shown(c) : c)}</td>` : `<th scope="row">${e(String(c))}</th>`)).join("")}</tr>`,
    )
    .join("")}</tbody></table></details>`;
}

const figure = (label: string, body: string) =>
  `<figure class="cf-chart"><figcaption>${e(label)}</figcaption>${body}</figure>`;

function line(a: Record<string, unknown>): string {
  const label = text(a.label) || "Trend";
  const x = list(a.x, most.points).map((v) => text(v, 40));
  const series = list(a.series, most.series).map((s) => {
    const r = record(s);
    const values = list(r.values, most.points);
    return { name: text(r.name, 60), values: x.map((_, i) => Math.max(0, num(values[i]))) };
  });
  const W = 640;
  const H = 220;
  const pad = { l: 56, r: 12, t: 12, b: 26 };
  const top = ceiling(Math.max(0, ...series.flatMap((s) => s.values)));
  const px = (i: number) =>
    pad.l + (x.length < 2 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (x.length - 1));
  const py = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const grid = [0, 0.5, 1]
    .map(
      (f) =>
        `<line class="cf-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${py(top * f)}" y2="${py(top * f)}"/><text class="cf-axis" x="${pad.l - 6}" y="${py(top * f) + 4}" text-anchor="end">${e(shown(top * f))}</text>`,
    )
    .join("");
  const ends = x.length
    ? `<text class="cf-axis" x="${pad.l}" y="${H - 6}">${e(x[0] ?? "")}</text><text class="cf-axis" x="${W - pad.r}" y="${H - 6}" text-anchor="end">${e(x.at(-1) ?? "")}</text>`
    : "";
  const paths = series
    .map((s, j) => {
      const d = s.values
        .map((v, i) => `${i ? "L" : "M"}${px(i).toFixed(1)} ${py(v).toFixed(1)}`)
        .join(" ");
      const dot =
        x.length === 1
          ? `<circle class="cf-s${j + 1}" cx="${px(0)}" cy="${py(s.values[0] ?? 0)}" r="3"/>`
          : "";
      return `<path class="cf-line cf-s${j + 1}" d="${d}"/>${dot}`;
    })
    .join("");
  const total = (s: { values: number[] }) => s.values.reduce((t, v) => t + v, 0);
  const summary = `${label}: ${series.map((s) => `${s.name} ${shown(total(s))} in all`).join(", ")}${x.length ? `, ${x[0]} to ${x.at(-1)}` : ""}`;
  const key =
    series.length > 1
      ? `<ul class="cf-key">${series.map((s, j) => `<li><span class="cf-swatch cf-s${j + 1}"></span>${e(s.name)}</li>`).join("")}</ul>`
      : "";
  return figure(
    label,
    `${key}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${e(summary)}" preserveAspectRatio="none">${grid}${ends}${paths}</svg>${numbers(
      label,
      ["", ...series.map((s) => s.name)],
      x.map((d, i) => [d, ...series.map((s) => s.values[i] ?? 0)]),
    )}`,
  );
}

function bars(a: Record<string, unknown>): string {
  const label = text(a.label) || "Comparison";
  const rows = list(a.bars, most.bars).map((b) => {
    const r = record(b);
    return { name: text(r.name, 80), value: Math.max(0, num(r.value)), note: text(r.note, 40) };
  });
  const top = Math.max(0, ...rows.map((r) => r.value)) || 1;
  return figure(
    label,
    `<ul class="cf-bars">${rows
      .map(
        (r) =>
          `<li><span class="cf-bar-name">${e(r.name)}</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="cf-track" width="100" height="8" rx="4"/><rect class="cf-s1" width="${((100 * r.value) / top).toFixed(2)}" height="8" rx="4"/></svg><span class="cf-bar-value">${e(shown(r.value))}${r.note ? ` <small>${e(r.note)}</small>` : ""}</span></li>`,
      )
      .join("")}</ul>`,
  );
}

function stat(a: Record<string, unknown>): string {
  const label = text(a.label, 60);
  const value = typeof a.value === "string" ? text(a.value, 30) : shown(num(a.value));
  let change = "";
  if (a.previous !== undefined && typeof a.value === "number") {
    const before = num(a.previous);
    const pct = before ? Math.round((100 * (a.value - before)) / before) : null;
    const way = a.value > before ? "up" : a.value < before ? "down" : "same";
    const words = way === "same" ? "no change" : pct === null ? "new" : `${way} ${Math.abs(pct)}%`;
    change = `<span class="cf-change cf-${way}">${e(words)}</span>`;
  }
  const trend = list(a.trend, most.trend).map((v) => Math.max(0, num(v)));
  let spark = "";
  if (trend.length > 1) {
    const top = Math.max(...trend) || 1;
    const d = trend
      .map(
        (v, i) =>
          `${i ? "L" : "M"}${((i * 100) / (trend.length - 1)).toFixed(1)} ${(28 - (26 * v) / top).toFixed(1)}`,
      )
      .join(" ");
    spark = `<svg class="cf-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path class="cf-line cf-s1" d="${d}"/></svg>`;
  }
  const note = a.note ? `<span class="cf-stat-note">${e(text(a.note, 60))}</span>` : "";
  // Words, such as a name, are set smaller than a number so they fit without breaking.
  const words = typeof a.value === "string" && /[a-z]{3}/i.test(value) ? " cf-stat-words" : "";
  return `<div class="cf-stat${words}"><span class="cf-stat-label">${e(label)}</span><strong>${e(value)}</strong>${change}${note}${spark}</div>`;
}

function split(a: Record<string, unknown>): string {
  const label = text(a.label) || "Shares";
  const parts = list(a.parts, most.parts).map((p) => {
    const r = record(p);
    return { name: text(r.name, 60), value: Math.max(0, num(r.value)) };
  });
  const whole = parts.reduce((t, p) => t + p.value, 0);
  const pct = (v: number) => (whole ? Math.round((100 * v) / whole) : 0);
  let x = 0;
  const rects = parts
    .map((p, j) => {
      const w = whole ? (100 * p.value) / whole : 0;
      const r = `<rect class="cf-s${j + 1}" x="${x.toFixed(2)}" width="${w.toFixed(2)}" height="10"/>`;
      x += w;
      return r;
    })
    .join("");
  const summary = `${label}: ${parts.map((p) => `${p.name} ${pct(p.value)}%`).join(", ")}`;
  if (a.compact)
    return `<svg class="cf-split cf-split-small" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${e(summary)}"><rect class="cf-track" width="100" height="10"/>${rects}</svg>`;
  return figure(
    label,
    `<svg class="cf-split" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="${e(summary)}"><rect class="cf-track" width="100" height="10"/>${rects}</svg><ul class="cf-key cf-split-key">${parts
      .map(
        (p, j) =>
          `<li><span class="cf-dot cf-s${j + 1}"></span>${e(p.name)} <strong>${pct(p.value)}%</strong> <small>${e(shown(p.value))}</small></li>`,
      )
      .join("")}</ul>`,
  );
}

function meter(a: Record<string, unknown>): string {
  const value = Math.max(0, num(a.value));
  const max = Math.max(value, num(a.max)) || 1;
  const words = typeof a.shown === "string" ? text(a.shown, 30) : shown(value);
  return `<span class="cf-meter"><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="cf-track" width="100" height="6" rx="3"/><rect class="cf-s1" width="${((100 * value) / max).toFixed(2)}" height="6" rx="3"/></svg><span>${e(words)}</span></span>`;
}

/** HTML for a `chart(...)` node, or nothing for a kind there isn't. */
export function chartToHtml(attrs: unknown): string {
  const a = record(attrs);
  if (a.kind === "line") return line(a);
  if (a.kind === "bars") return bars(a);
  if (a.kind === "stat") return stat(a);
  if (a.kind === "split") return split(a);
  if (a.kind === "meter") return meter(a);
  return "";
}
