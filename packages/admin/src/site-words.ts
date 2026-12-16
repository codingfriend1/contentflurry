import {
  type Doc,
  keyIdPrefix,
  memberPrefix,
  olderVersion,
  placeLabel,
  resolveThemeOptions,
  type SettingValue,
  type ThemeOption,
  themeSettingsFor,
} from "@contentflurry/core";
import type { Context } from "hono";
import { html } from "hono/html";
import type { NpmOffer } from "./options.ts";
import { andList } from "./role-words.ts";
import type { Areas, Frame, Session } from "./tools.ts";

export const npmLink = (name: string) =>
  html`<a href="https://www.npmjs.com/package/${name}" target="_blank" rel="noopener noreferrer">${name}</a>`;
export const whoMadeIt = (
  offer: { package: string; version: string; about: NpmOffer["about"] },
  what: string,
) => html`${offer.about.deprecated ? html`<section class="card must-choose"><h2>Its maker says not to use it any more</h2><p>${offer.about.deprecated}</p></section>` : ""}
      <section class="card"><h2>Who made it</h2>
        <ul>
          <li>${npmLink(offer.package)}, version ${offer.version}</li>
          ${offer.about.publisher ? html`<li>Published by <strong>${offer.about.publisher}</strong> on npm</li>` : ""}
          ${offer.about.license ? html`<li>License: ${offer.about.license}</li>` : ""}
          <li>${offer.about.repository ? html`<a href="${offer.about.repository}" target="_blank" rel="noopener noreferrer">Its source code</a>` : "It doesn't say where its source code is"}</li>
        </ul>
        <p class="warning"><strong>ContentFlurry didn't check this ${what}.</strong> Add it only if you trust the people who made it.</p>
      </section>`;

// The same before they're checked: what was typed or picked for each setting.
export function sentOptions(
  declared: Record<string, ThemeOption>,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const [key, o] of Object.entries(declared)) {
    const v = body[`opt_${key}`];
    const all = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
    const last = all[all.length - 1];
    // A list of checkboxes sends an empty marker too, so ticking none still saves "none".
    if (o.kind === "choice" && o.many) {
      if (all.length) raw[key] = all.filter(Boolean);
    } else if (o.kind === "boolean" && last !== undefined) raw[key] = last === "true";
    else if (last !== undefined) raw[key] = last;
  }
  return raw;
}

/** What pages say about this site: who did something, its name, and what its theme and plugins are up to. */
export function siteWords(admin: Session & Areas & Frame) {
  const { broker, me, originOf, options, manages } = admin;

  // Email: the mail account the site sends through, and what it tells the owner.
  const siteTitle = () => String(broker.query(me(), "site", { limit: 1 })[0]?.data.title ?? "");
  const siteName = (c: Context) => siteTitle() || new URL(originOf(c)).host;
  const mailOn = () => (options.sendMail && manages() ? broker.mailSettings(me()) : null);

  const pluginLabel = (name: string) => options.pluginShelf?.entry(name)?.label ?? name;

  const themePlaces = () => options.site?.places?.() ?? [];
  /** The pieces of plugins that are on, each with its name and whether visitors can see it. */
  const placed = () => {
    const places = themePlaces();
    return (options.plugins?.pieces() ?? [])
      .filter((x) => options.plugins?.isActive(x.plugin))
      .map((x) => ({
        ...x,
        label: [pluginLabel(x.plugin), x.piece.label].filter(Boolean).join(": "),
        shows: places.some((p) => p.id === x.place),
      }));
  };
  /** Pieces the owner didn't hide, that the theme has no place for. */
  const homeless = () => placed().filter((x) => x.place !== null && !x.shows);
  const missingPlaces = (pieces: ReturnType<typeof placed>) => {
    const names = [...new Set(pieces.map((x) => `“${placeLabel(x.place ?? "")}”`))];
    return `Your theme has no place called ${andList(names)}.`;
  };
  /** Where a plugin shows, in a sentence, with a link to change it. */
  const whereItShows = (name: string) => {
    const mine = placed().filter((x) => x.plugin === name);
    if (!mine.length) return "";
    const at = mine.filter((x) => x.shows).map((x) => placeLabel(x.place ?? "", themePlaces()));
    const lost = mine.find((x) => x.place !== null && !x.shows);
    return html`<p${lost ? html` class="warning"` : ""}>${
      at.length
        ? html`Its place is <strong>${andList(at)}</strong>.`
        : lost
          ? html`<strong>It isn't showing.</strong> ${missingPlaces([lost])}`
          : "You've hidden it from your pages."
    } <a href="/admin/places" aria-label="Change where ${pluginLabel(name)} shows">Change</a></p>`;
  };

  const hasServices = (name: string) =>
    Boolean(options.plugins?.has(name)) &&
    Object.keys(options.plugins?.status(name).plugin.info.services ?? {}).length > 0;
  /** What the owner still has to fill in before a plugin can contact its services, in words. */
  const missingServices = (name: string): string[] =>
    options.plugins?.reachesOut && hasServices(name)
      ? options.plugins
          .services(me(), name)
          .filter((s) => !s.ready)
          .map((s) => (s.host ? `a key for ${s.host}` : `the address of its ${s.service} service`))
      : [];

  // The home page (or another path) with design settings that aren't saved yet. The settings come
  // in the address and only reach the page through designCss, which keeps known colors and fonts.
  const declaredOptions = () => options.site?.options?.() ?? {};
  const currentThemeId = () => options.site?.themeId?.() ?? "site";
  const currentThemeName = () =>
    options.themes?.gallery?.(me()).find((t) => t.inUse)?.name ?? "your theme";
  const nameOf = (id: string, people: { id: string; name: string }[]) =>
    people.find((p) => p.id === id)?.name ?? who(id);

  // ContentFlurry's own version. The site looks for a newer one only if someone turned that on, or
  // presses the button.
  const newRelease = () => {
    if (!options.updates) return null;
    const running = options.updates.version;
    const { latest } = broker.updateCheck(me());
    if (!latest || !olderVersion(running, latest.version)) return null;
    const releases = latest.releases.filter((r) => olderVersion(running, r.version));
    return { ...latest, releases, security: releases.some((r) => r.security) };
  };

  // The name to show for whoever did something: "You" is whoever is looking, not always the owner.
  function who(id: string): string {
    if (id === me().id) return "You";
    if (id.startsWith("agent:") && !id.startsWith(keyIdPrefix)) return "Claude";
    if (id.startsWith("system:")) return "ContentFlurry";
    if (id.startsWith(memberPrefix)) return "A member";
    return broker.authorName(me(), id);
  }

  // The values from `opt_<name>` form fields, kept only for options the theme declares.
  function themeOptionsFrom(body: Record<string, unknown>): Record<string, SettingValue> {
    const declared = declaredOptions();
    return resolveThemeOptions(declared, sentOptions(declared, body));
  }

  // The home page with the style that's picked, beside the choices.
  // The home page with the saved settings, for the Theme page and the Customize preview.
  function designPreviewSrc(doc: Doc | null): string {
    const query = new URLSearchParams(
      Object.entries(
        resolveThemeOptions(declaredOptions(), themeSettingsFor(doc?.data, currentThemeId())),
      ).flatMap(([k, v]): [string, string][] =>
        Array.isArray(v)
          ? [[`opt_${k}`, ""], ...v.map((x): [string, string] => [`opt_${k}`, x])]
          : [[`opt_${k}`, typeof v === "boolean" ? (v ? "true" : "") : String(v)]],
      ),
    );
    return `/admin/design/preview?${query.toString()}`;
  }

  return {
    pluginLabel,
    missingServices,
    newRelease,
    homeless,
    missingPlaces,
    who,
    currentThemeId,
    themeOptionsFrom,
    declaredOptions,
    currentThemeName,
    designPreviewSrc,
    siteTitle,
    siteName,
    themePlaces,
    placed,
    whereItShows,
    hasServices,
    nameOf,
    mailOn,
  };
}
