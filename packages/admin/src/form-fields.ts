import {
  contrastRatio,
  docToMarkdown,
  isTimeZone,
  typeName as label,
  type Media,
  typeNames as plural,
  resolveThemeOptions,
  type ThemeOption,
  timeZones,
  toZoned,
  zoneOffset,
} from "@contentflurry/core";
import { textPieceName } from "@contentflurry/plugins";
import type { FieldDef } from "@contentflurry/schema";
import { html } from "hono/html";
import { siteZone, when } from "./dates.ts";
import { type Html, singular } from "./html.ts";
import { flattenMenu } from "./read-form.ts";
import type { Areas, Frame, RoleWords, Session, SiteWords } from "./tools.ts";

/** Every time zone by region, with how far it is from UTC today: "Chicago (UTC−6)". */
export function zonePicker(id: string, name: string, value: unknown, guess = false): Html {
  const regions = Map.groupBy(timeZones(), ([z]) => (z.includes("/") ? z.split("/")[0] : "UTC"));
  const ahead = (minutes: number) => {
    const m = Math.abs(minutes);
    const rest = m % 60 ? `:${String(m % 60).padStart(2, "0")}` : "";
    return minutes ? `UTC${minutes < 0 ? "−" : "+"}${Math.floor(m / 60)}${rest}` : "UTC";
  };
  const place = (z: string) => z.split("/").slice(1).join(", ").replaceAll("_", " ");
  return html`<select id="${id}" name="${name}" data-picker ${guess ? "data-guess-zone" : ""}>
    <option value="">Not chosen (UTC)</option>
    ${typeof value === "string" && isTimeZone(value) && !timeZones().some(([z]) => z === value) ? html`<option value="${value}" selected>${ahead(zoneOffset(value, Date.now()))}${value.startsWith("Etc/") ? ", without daylight saving" : ` (${value})`}</option>` : ""}
    ${[...regions].map(
      ([region, zones]) =>
        html`<optgroup label="${region ?? ""}">${zones.map(([z, m]) => html`<option value="${z}" ${z === value ? "selected" : ""}>${place(z) ? `${place(z)} (${ahead(m)})` : z}</option>`)}</optgroup>`,
    )}
  </select>`;
}

/** A control for each kind of field: on content, and in the settings of themes and plugins. */
export function formFields(admin: Session & Areas & Frame & SiteWords & RoleWords) {
  const { options, pluginLabel, broker, me } = admin;

  /** What plugins can show in the text of a page, for the editor. `name` is how the text says it. */
  const textPieces = () => {
    const all = options.plugins?.textPieces() ?? [];
    return all.map((x) => ({
      name: textPieceName(x, all),
      label: [pluginLabel(x.plugin), x.piece.label].filter(Boolean).join(": "),
      on: options.plugins?.isActive(x.plugin) ?? false,
    }));
  };

  // The theme's own colors, which apply wherever a design setting is left empty.
  // A control for each setting the theme declares in theme.json: palettes as cards drawn in their
  // own colors, single colors as pickers (with a readability check when the theme names a pair),
  // fonts and choices as segmented buttons, yes-or-no settings as switches.
  function settingsPicker(declared: Record<string, ThemeOption>, saved: unknown): Html {
    if (!Object.keys(declared).length)
      return html`<p class="notice">This theme doesn't offer any settings. Ask Claude to add some, or try another theme on the Theme page.</p>`;
    const values = resolveThemeOptions(declared, saved);
    const help = (o: ThemeOption) => (o.help ? html`<small class="muted">${o.help}</small>` : "");
    const segmented = (key: string, label: string, choices: [string, string][]) =>
      html`<div class="segmented" role="radiogroup" aria-label="${label}">
        ${choices.map(
          ([id, name]) =>
            html`<label><input type="radio" name="opt_${key}" value="${id}" ${values[key] === id ? "checked" : ""} /><span>${name}</span></label>`,
        )}
      </div>`;
    const control = ([key, o]: [string, ThemeOption]): Html => {
      switch (o.type) {
        case "palette":
          return html`<fieldset class="kits">
            <legend>${o.label}</legend>${help(o)}
            <div class="kit-grid">
              ${Object.entries(o.choices).map(([id, c]) => {
                const v = (...names: string[]) =>
                  names.map((n) => c.vars[`--cf-color-${n}`]).find(Boolean) ??
                  Object.values(c.vars).find((x) => x.startsWith("#")) ??
                  "#888888";
                return html`<label class="kit">
                  <input type="radio" name="opt_${key}" value="${id}" ${values[key] === id ? "checked" : ""} />
                  <svg viewBox="0 0 120 72" aria-hidden="true" focusable="false">
                    <rect width="120" height="72" fill="${v("background")}" />
                    <rect x="10" y="40" width="100" height="24" rx="4" fill="${v("surface", "border", "background")}" />
                    <text x="10" y="30" font-size="22" font-weight="700" font-family="Georgia, serif" fill="${v("heading", "text")}">Aa</text>
                    <rect x="52" y="14" width="56" height="5" rx="2.5" fill="${v("text")}" opacity=".55" />
                    <rect x="52" y="24" width="40" height="5" rx="2.5" fill="${v("text")}" opacity=".35" />
                    <rect x="18" y="47" width="34" height="10" rx="5" fill="${v("accent")}" />
                    <circle cx="100" cy="52" r="5" fill="${v("quote", "accent")}" />
                  </svg>
                  <span class="kit-name">${c.name}</span>
                </label>`;
              })}
            </div>
          </fieldset>`;
        case "color": {
          const other = o.contrastWith ? declared[o.contrastWith] : undefined;
          const ratio =
            other?.type === "color"
              ? contrastRatio(String(values[key]), String(values[o.contrastWith as string]))
              : null;
          return html`<div class="field color-setting">
            <label for="opt_${key}">${o.label}</label>
            <span class="swatch-row"><input id="opt_${key}" type="color" name="opt_${key}" value="${String(values[key])}" /></span>
            ${
              ratio === null || !other
                ? ""
                : html`<small class="contrast-note ${ratio >= 4.5 ? "ok" : "low"}" data-contrast="${key},${o.contrastWith}">Against ${other.label.toLowerCase()}: <strong>${ratio.toFixed(1)} to 1</strong> <span>${ratio >= 4.5 ? "Easy to read." : "Too faint for many readers. Aim for at least 4.5 to 1."}</span></small>`
            }
            ${help(o)}
          </div>`;
        }
        case "font":
          return html`<div class="field"><span class="label">${o.label}</span>${segmented(
            key,
            o.label,
            Object.keys(o.choices).map((n) => [n, n]),
          )}${help(o)}</div>`;
        case "choice":
          return html`<div class="field"><span class="label">${o.label}</span>${segmented(key, o.label, Object.entries(o.choices))}${help(o)}</div>`;
        case "text":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label>${
            o.multiline
              ? html`<textarea id="opt_${key}" name="opt_${key}" rows="3" maxlength="${o.maxLength}" placeholder="${o.placeholder ?? ""}">${String(values[key])}</textarea>`
              : html`<input id="opt_${key}" type="text" name="opt_${key}" value="${String(values[key])}" maxlength="${o.maxLength}" placeholder="${o.placeholder ?? ""}" />`
          }${help(o)}</div>`;
        case "number":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label><input id="opt_${key}" class="number" type="number" name="opt_${key}" value="${String(values[key])}" ${o.min !== undefined ? html`min="${o.min}"` : ""} ${o.max !== undefined ? html`max="${o.max}"` : ""} step="${o.step ?? "any"}" />${help(o)}</div>`;
        case "select":
          return html`<div class="field"><label for="opt_${key}">${o.label}</label><select id="opt_${key}" name="opt_${key}">${Object.entries(
            o.choices,
          ).map(
            ([id, name]) =>
              html`<option value="${id}" ${values[key] === id ? "selected" : ""}>${name}</option>`,
          )}</select>${help(o)}</div>`;
        case "multiselect": {
          const picked = new Set(values[key] as string[]);
          return html`<fieldset class="field checks"><legend>${o.label}</legend>${help(o)}<input type="hidden" name="opt_${key}" value="" />${Object.entries(
            o.choices,
          ).map(
            ([id, name]) =>
              html`<label class="check"><input type="checkbox" name="opt_${key}" value="${id}" ${picked.has(id) ? "checked" : ""} /> ${name}</label>`,
          )}</fieldset>`;
        }
        case "image":
          return mediaInput(
            `opt-${key}`,
            `opt_${key}`,
            { kind: "media", label: o.label, accept: ["image/*"] } as FieldDef & { kind: "media" },
            values[key],
            help(o),
          );
        case "boolean":
          return html`<div class="field"><input type="hidden" name="opt_${key}" value="0" />
            <label class="toggle"><input type="checkbox" name="opt_${key}" value="1" ${values[key] ? "checked" : ""} /> ${o.label}</label>${help(o)}</div>`;
      }
    };
    return html`<div class="theme-options">${Object.entries(declared).map(control)}</div>`;
  }

  // The menu as rows people can read: label, address (with the site's pages offered), position and
  // whether it's in the dropdown of the row above. Plain form fields, so it works without scripts.
  function menuInput(value: unknown): Html {
    const rows = flattenMenu(value);
    const blank = { label: "", url: "", level: 0 };
    const all = [...rows, blank, blank, blank];
    const targets = Object.entries(broker.types).flatMap(([t, d]) =>
      d.route && !broker.isPrivateType(t)
        ? broker
            .query(me(), t, { limit: 500 })
            .filter((doc) => doc.slug)
            .map((doc) => ({
              url: d.route?.replace(":slug", String(doc.slug)) ?? "",
              title: `${String(doc.data[d.title ?? "title"] ?? doc.slug)} (${singular(t).toLowerCase()})`,
            }))
        : [],
    );
    return html`<fieldset class="menu">
      <legend>Links</legend>
      <p class="muted">Drag the ⠿ handle to reorder, or change the numbers (2.5 goes between 2 and 3). Put a link in the dropdown of the link above it with "In dropdown". Clear a label to remove that link. The empty rows at the end add new links.</p>
      <input type="hidden" name="menu_rows" value="1" />
      <datalist id="menu-targets">${targets.map((t) => html`<option value="${t.url}">${t.title}</option>`)}</datalist>
      <table>
        <thead><tr><th scope="col">Order</th><th scope="col">Label</th><th scope="col">Address</th><th scope="col">Where</th></tr></thead>
        <tbody>
          ${all.map(
            (r, i) => html`<tr class="${r.level ? "child" : ""}">
              <td><input name="menu_order" type="number" min="0" step="any" value="${i + 1}" aria-label="Order of link ${i + 1}" /></td>
              <td><input name="menu_label" value="${r.label}" aria-label="Label of link ${i + 1}" /></td>
              <td><input name="menu_url" value="${r.url}" list="menu-targets" placeholder="/about or https://…" aria-label="Address of link ${i + 1}" /></td>
              <td><select name="menu_level" aria-label="Where link ${i + 1} goes">
                <option value="0" ${r.level ? "" : "selected"}>In the menu</option>
                <option value="1" ${r.level ? "selected" : ""}>In dropdown</option>
              </select></td>
            </tr>`,
          )}
        </tbody>
      </table>
    </fieldset>`;
  }

  // One image from the library: the current one, then a grid of recent images to choose from
  // with radio buttons, so it works without scripts and with a keyboard. The stored value stays
  // the media id.
  function mediaInput(
    id: string,
    name: string,
    field: FieldDef & { kind: "media" },
    value: unknown,
    help: Html | string,
  ): Html {
    const current = typeof value === "string" && value ? value : null;
    let chosen: Media | null = null;
    if (current) {
      try {
        chosen = broker.media(me(), current);
      } catch {
        chosen = null;
      }
    }
    const images = (m: Media) =>
      !field.accept ||
      field.accept.some(
        (a) => a === m.mime || (a.endsWith("/*") && m.mime.startsWith(a.slice(0, -1))),
      );
    const recent = broker.listMedia(me(), { limit: 48 }).items.filter(images);
    const options =
      chosen && !recent.some((m) => m.id === chosen.id) ? [chosen, ...recent] : recent;
    const nameOf = field.label ?? label(name);
    return html`<fieldset class="field media-field" id="${id}" data-name="${name}" data-accept="${(field.accept ?? []).join(",")}" ${field.required ? "data-required" : ""}>
      <legend>${nameOf}${field.required ? " *" : ""}</legend>
      <div class="media-current">
        ${
          chosen
            ? html`<img src="${chosen.url}" alt="" /><div><strong>${chosen.filename}</strong><span class="muted">${chosen.alt ? `Description: ${chosen.alt}` : "No description yet"}</span><a href="/admin/media/${chosen.id}">Edit image details</a></div>`
            : current
              ? html`<p class="muted">The chosen image is missing. Choose another.</p>`
              : html`<p class="muted">No image chosen.</p>`
        }
      </div>
      <details class="media-choose">
        <summary class="button small">${chosen ? "Change image" : "Choose image"}</summary>
        ${
          options.length
            ? html`<div class="media-options">
                ${field.required ? "" : html`<label class="media-option none"><input type="radio" name="${name}" value="" ${current ? "" : "checked"} /><span>No image</span></label>`}
                ${options.map(
                  (m) =>
                    html`<label class="media-option"><input type="radio" name="${name}" value="${m.id}" ${m.id === current ? "checked" : ""} /><img src="${m.url}" alt="" loading="lazy" /><span>${m.filename}</span></label>`,
                )}
              </div>`
            : html`<p class="muted">There are no images yet.</p>`
        }
        <p class="muted">${options.length >= 48 ? "Showing the newest images. " : ""}<a href="/admin/media" target="_blank" rel="noopener">Upload or find images in the library</a>, then reload this page to see them.</p>
      </details>
      ${current && !options.some((m) => m.id === current) ? html`<input type="hidden" name="${name}" value="${current}" />` : ""}
      ${help}
    </fieldset>`;
  }

  // A field someone can read but not change.
  function fieldShown(name: string, field: FieldDef, value: unknown): Html {
    const empty =
      value === null ||
      value === undefined ||
      value === "" ||
      (Array.isArray(value) && !value.length);
    const ids = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === "string");
    const names = () => {
      const known = new Map(
        broker.choices(me(), (field as { to: string }).to, ids).map((o) => [o.id, o.name]),
      );
      return ids.map((id) => known.get(id) ?? "One you can't see").join(", ");
    };
    const shown =
      field.kind === "boolean"
        ? value
          ? "Yes"
          : "No"
        : empty
          ? "Empty"
          : field.kind === "richText"
            ? docToMarkdown(value)
            : field.kind === "reference"
              ? names()
              : field.kind === "datetime"
                ? when(String(value))
                : typeof value === "object"
                  ? JSON.stringify(value, null, 2)
                  : String(value);
    return html`<div class="field read-only"><span class="label">${field.label ?? label(name)} <span class="muted">(read only)</span></span><div class="${empty ? "muted" : ""}">${shown}</div></div>`;
  }

  function fieldInput(
    name: string,
    field: FieldDef,
    value: unknown,
    visual = false,
    focus = false,
  ): Html {
    const id = `f-${name}`;
    const req = field.required ? "required" : "";
    const lbl = html`<label for="${id}">${field.label ?? label(name)}${field.required ? " *" : ""}</label>`;
    const help = field.help ? html`<p class="muted">${field.help}</p>` : "";
    switch (field.kind) {
      case "richText":
        // With the visual editor, the box carries the document as JSON for the script to load;
        // the script falls back to this Markdown box when it can't hold the document exactly.
        // Focus sits by the text it focuses; a checkbox, so no script is needed.
        return html`<div class="field rich">${
          focus
            ? html`<div class="field-head">${lbl}<label class="button small focus-toggle"><input type="checkbox" id="focus" />Focus</label><button name="_then" value="save" class="small focus-save">Save draft</button><label for="focus" class="button small focus-exit">Exit focus</label></div>`
            : lbl
        }<textarea id="${id}" name="${name}" rows="18" class="mono" ${
          visual
            ? html`data-rich-json="${JSON.stringify(value ?? null)}" data-rich-plugins="${JSON.stringify(textPieces())}" data-rich-blocks="${JSON.stringify(options.site?.blocks?.() ?? [])}"`
            : ""
        }>${docToMarkdown(value)}</textarea>
          <p class="muted md-help">Write in Markdown: **bold**, *italic*, ## heading, - list, [link](https://…), footnotes[^1]. A YouTube link alone on its line shows the video. For a callout, banner or row of features, see <a href="https://contentflurry.com/guides/writing-and-publishing#blocks" target="_blank" rel="noopener">the guide</a>.</p>
          <p class="muted">${
            visual
              ? html`<a href="?markdown">Edit as Markdown instead</a> (save first: unsaved changes are lost)`
              : html`<a href="?">Use the visual editor</a> (save first: unsaved changes are lost)`
          }</p>${help}</div>`;
      case "boolean":
        return html`<div class="field"><label class="check"><input type="checkbox" id="${id}" name="${name}" value="true" ${value ? "checked" : ""} /> ${field.label ?? label(name)}</label>${help}</div>`;
      case "enum":
        return html`<div class="field">${lbl}<select id="${id}" name="${name}"><option value=""></option>${field.values.map((v) => html`<option ${v === value ? "selected" : ""}>${v}</option>`)}</select>${help}</div>`;
      case "reference": {
        const picked: unknown[] = Array.isArray(value) ? value : value ? [value] : [];
        const chosen = new Set(picked);
        // The chosen ones come first, in their saved order, so the list keeps that order.
        const rank = (id: string) => (chosen.has(id) ? picked.indexOf(id) : picked.length);
        const offered = broker.choices(me(), field.to);
        // Something picked by someone who can see more stays picked when this form is saved.
        const known = new Set(offered.map((o) => o.id));
        const hiddenPicks = picked
          .filter((x): x is string => typeof x === "string" && !known.has(x))
          .map((x) => ({ id: x, name: `A ${singular(field.to)} you can't see` }));
        const options = [...hiddenPicks, ...offered]
          .map((o, i) => ({ o, i }))
          .sort((a, b) => rank(a.o.id) - rank(b.o.id) || a.i - b.i)
          .map(({ o }) => o);
        // An empty list is a dead end, so say where its choices come from instead.
        if (!options.length) {
          const one = singular(field.to);
          const what = [
            plural(field.to).toLowerCase(),
            `${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`,
          ];
          return html`<div class="field"><span class="label">${field.label ?? label(name)}${field.required ? " *" : ""}</span>${
            field.many ? "" : html`<input type="hidden" name="${name}" value="" />`
          }<small class="muted">No ${what[0]} to pick from yet. ${
            broker.may(me(), "create", { type: field.to })
              ? html`<a href="/admin/new/${field.to}">Add ${what[1]}</a>, then choose it here.`
              : "Someone who manages the site can add one."
          }</small></div>`;
        }
        return html`<div class="field">${lbl}<select id="${id}" name="${name}" data-picker ${field.many ? "multiple" : ""}>
          ${field.many ? "" : html`<option value=""></option>`}
          ${options.map((o) => html`<option value="${o.id}" ${chosen.has(o.id) ? "selected" : ""}>${o.name}</option>`)}
          </select>${help}</div>`;
      }
      case "datetime":
        return html`<div class="field">${lbl}<input type="datetime-local" id="${id}" name="${name}" value="${typeof value === "string" ? toZoned(value, siteZone.getStore() ?? "UTC") : ""}" /><input type="hidden" name="${name}__was" value="${typeof value === "string" ? value : ""}" />${help}</div>`;
      case "number":
        return html`<div class="field">${lbl}<input type="number" id="${id}" name="${name}" value="${value ?? ""}" ${req} />${help}</div>`;
      case "media":
        if (!field.many) return mediaInput(id, name, field, value, help);
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      case "json":
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      default:
        if (field.kind === "text" && field.format === "timeZone")
          return html`<div class="field">${lbl}${zonePicker(id, name, value)}${help}</div>`;
        return field.kind === "text" && field.multiline
          ? html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="3" ${req}>${String(value ?? "")}</textarea>${help}</div>`
          : html`<div class="field">${lbl}<input id="${id}" name="${name}" value="${String(value ?? "")}" ${req} />${help}</div>`;
    }
  }

  return { fieldShown, settingsPicker, menuInput, fieldInput, mediaInput };
}
