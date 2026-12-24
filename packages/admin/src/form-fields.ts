import {
  contrastRatio,
  type Doc,
  docToMarkdown,
  isContentFlurryError,
  isTimeZone,
  typeName as label,
  type Media,
  resolveThemeOptions,
  type ThemeOption,
  timeZones,
  toZoned,
  zoneOffset,
} from "@contentflurry/core";
import { textWidgetName } from "@contentflurry/plugins";
import { type FieldDef, linksTo, moneyText } from "@contentflurry/schema";
import { html } from "hono/html";
import { shortDate, siteZone, when } from "./dates.ts";
import { type Html, typeWords } from "./html.ts";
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
  const { plural, singular } = typeWords(broker);

  /** What plugins can show in the text of a page, for the editor. `name` is how the text says it. */
  const textWidgets = () => {
    const all = options.plugins?.widgets.inText() ?? [];
    return all.map((x) => ({
      name: textWidgetName(x, all),
      label: [pluginLabel(x.plugin), x.widget.label].filter(Boolean).join(": "),
      on: options.plugins?.isActive(x.plugin) ?? false,
    }));
  };

  const segmented = (name: string, title: string, choices: [string, string][], value: unknown) =>
    html`<div class="segmented" role="radiogroup" aria-label="${title}">
      ${choices.map(
        ([id, words]) =>
          html`<label><input type="radio" name="${name}" value="${id}" ${value === id ? "checked" : ""} /><span>${words}</span></label>`,
      )}
    </div>`;

  // The theme's own colors, which apply wherever a design setting is left empty.
  // A control for each setting the theme declares in theme.json: palettes as cards drawn in their
  // own colors, single colors as pickers (with a readability check when the theme names a pair),
  // fonts and choices as segmented buttons, yes-or-no settings as switches.
  function settingsPicker(declared: Record<string, ThemeOption>, saved: unknown): Html {
    if (!Object.keys(declared).length)
      return html`<p class="notice">This theme doesn't offer any settings. Ask Claude to add some, or try another theme on the Theme page.</p>`;
    const values = resolveThemeOptions(declared, saved);
    const help = (o: ThemeOption) => (o.help ? html`<small class="muted">${o.help}</small>` : "");
    const control = ([key, o]: [string, ThemeOption]): Html => {
      switch (o.kind) {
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
            other?.kind === "color"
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
            `opt_${key}`,
            o.label,
            Object.keys(o.choices).map((n) => [n, n]),
            values[key],
          )}${help(o)}</div>`;
        default:
          return fieldInput(`opt_${key}`, o, values[key], { setting: true });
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
      d.route && !broker.isCollected(t)
        ? broker
            .find(me(), t, { limit: 500 })
            .filter((doc) => doc.slug)
            .map((doc) => ({
              url: d.route?.replace(":slug", String(doc.slug)) ?? "",
              title: `${String(doc.data[d.titleField ?? "title"] ?? doc.slug)} (${singular(t).toLowerCase()})`,
            }))
        : [],
    );
    return html`<fieldset class="menu">
      <legend>Links</legend>
      <p class="muted">Drag the ⠿ handle to reorder, or change the numbers (2.5 goes between 2 and 3).
        Put a link in the dropdown of the link above it with "In dropdown". Clear a label to remove that link. The empty rows at the end add new links.</p>
      <input type="hidden" name="menu_rows" value="1" />
      <datalist id="menu-targets">${targets.map((t) => html`<option value="${t.url}">${t.title}</option>`)}</datalist>
      <table>
        <thead><tr><th scope="col">Order</th><th scope="col">Label</th><th scope="col">Address</th><th scope="col">Where</th></tr></thead>
        <tbody>
          ${all.map(
            (r, i) => html`<tr class="${r.level ? "child" : ""}">
              <td><input name="menu_order" data-place type="number" min="0" step="any" value="${i + 1}" aria-label="Order of link ${i + 1}" /></td>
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

  /**
   * The posts filed under a category or tag, to put in order by hand. Rows with numbers, so it
   * works without scripts; `client/menu.ts` adds the dragging.
   */
  function postOrderInput(doc: { id: string; type: string } | null, value: unknown): Html {
    const field = Object.entries(broker.types.posts?.fields ?? {}).find(
      ([, f]) => f.kind === "reference" && linksTo(f).includes(doc?.type ?? ""),
    )?.[0];
    const filed = doc && field ? itemsOf("posts", field, doc.id) : [];
    return orderRows("posts", value, filed, "Order of its posts", false);
  }

  /** All of a type to put in order by hand, kept in the site's `orders` (D-197). */
  const typeOrderInput = (type: string, value: unknown): Html =>
    orderRows(
      type,
      value,
      itemsOf(type),
      `Order of all ${plural(type).toLowerCase()}`,
      type === "posts",
    );

  /**
   * Rows to put items in order. What has no place yet goes where a list shows it: first and newest
   * first among all posts (`newFirst`), last and oldest first everywhere else (D-191, D-197).
   */
  function orderRows(
    type: string,
    value: unknown,
    filed: Doc[],
    legend: string,
    newFirst: boolean,
  ): Html {
    const order = Array.isArray(value) ? value.filter((x) => typeof x === "string") : [];
    const date = (d: Doc) => String(d.data.publishedAt ?? d.createdAt);
    const place = (d: Doc) =>
      order.includes(d.id) ? order.indexOf(d.id) : newFirst ? -1 : order.length;
    const byDate = (a: Doc, b: Doc) => (date(a) < date(b) ? -1 : 1) * (newFirst ? -1 : 1);
    const rows = filed.sort((a, b) => place(a) - place(b) || byDate(a, b));
    // One this person can't see keeps its place. One that was taken out of here loses it.
    const seen = new Set([
      ...rows.map((d) => d.id),
      ...broker.choices(me(), type, order).map((o) => o.id),
    ]);
    const kept = order.filter((id) => !seen.has(id));
    const before = (id: string) =>
      rows.filter((d) => (order.includes(d.id) ? place(d) < order.indexOf(id) : newFirst)).length;
    const one = singular(type);
    const many = plural(type).toLowerCase();
    const title = broker.types[type]?.titleField ?? "title";
    const later = newFirst
      ? "Your theme can list them in this order, such as on your home page. Posts you add later go first."
      : type === "posts"
        ? "The first one is read first. Posts you add later go at the end."
        : `Your theme can list them in this order. Any ${one} you add later goes at the end.`;
    return html`<fieldset class="field menu post-order" id="order">
      <legend>${legend}</legend>
      <input type="hidden" name="post_order" value="1" />
      ${kept.map((id) => html`<input type="hidden" name="order_id" value="${id}" /><input type="hidden" name="order_place" value="${before(id) + 0.5}" />`)}
      ${
        rows.length
          ? html`<label class="toggle"><input type="checkbox" name="order_on" value="1" ${order.length ? "checked" : ""} /> Use my own order</label>
      <p class="muted">Drag the ⠿ handle, or use the up and down arrow keys on it. ${later} Turn this off to go by date again.</p>
      <table>
        <thead><tr><th scope="col">Order</th><th scope="col">${broker.kinds.called(type).one}</th><th scope="col">Date</th></tr></thead>
        <tbody>${rows.map((d, i) => {
          const name = String(d.data[title] || "Untitled");
          return html`<tr>
            <td><input type="hidden" name="order_id" value="${d.id}" /><input name="order_place" data-place type="number" min="0" step="any" value="${i + 1}" aria-label="Place of ${name}" /></td>
            <td><a href="/admin/edit/${d.id}" data-label>${name}</a></td>
            <td class="muted">${d.publishedVersionId ? shortDate(date(d)) : "Not live"}</td>
          </tr>`;
        })}</tbody>
      </table>`
          : html`<p class="muted">Once there are ${many} here, you can put them in order.</p>`
      }
    </fieldset>`;
  }

  /** Items of a type, or those filed under something, with drafts for who can see them. */
  const itemsOf = (type: string, field?: string, id?: string): Doc[] => {
    try {
      const query = field && id ? { [field]: id } : {};
      return broker.find(me(), type, { query, drafts: true, limit: 1000 });
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      return []; // Someone who can't see them here has none to put in order.
    }
  };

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
    const chosen = current ? broker.images.get(me(), current) : null;
    const images = (m: Media) =>
      !field.accept ||
      field.accept.some(
        (a) => a === m.mime || (a.endsWith("/*") && m.mime.startsWith(a.slice(0, -1))),
      );
    const recent = broker.images.find(me(), { limit: 48 }).filter(images);
    const options =
      chosen && !recent.some((m) => m.id === chosen.id) ? [chosen, ...recent] : recent;
    const nameOf = field.label ?? label(name);
    return html`<fieldset class="field media-field" id="${id}" data-name="${name}" data-accept="${(field.accept ?? []).join(",")}" ${field.required ? "data-required" : ""}>
      <legend>${nameOf}${field.required ? " *" : ""}</legend>
      <div class="media-current">
        ${
          chosen
            ? html`<img src="${chosen.url}" alt="" />
              <div><strong>${chosen.filename}</strong><span class="muted">${chosen.alt ? `Description: ${chosen.alt}` : "No description yet"}</span><a href="/admin/media/${chosen.id}">Edit image details</a></div>`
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
    return html`<div class="field read-only"><span class="label">${field.label ?? label(name)} <span class="muted">(read only)</span></span>
      <div class="${empty ? "muted" : ""}">${shown}</div>
      </div>`;
  }

  function fieldInput(
    name: string,
    field: FieldDef,
    value: unknown,
    { visual = false, focus = false, setting = false, following = "" } = {},
  ): Html {
    const id = `f-${name}`;
    const req = field.required ? "required" : "";
    const lbl = html`<label for="${id}">${field.label ?? label(name)}${field.required ? " *" : ""}</label>`;
    const title = field.label ?? label(name);
    const help = html`${field.help ? html`<p class="muted">${field.help}</p>` : ""}${field.sensitive ? html`<p class="muted">Sensitive: never shown on your site.</p>` : ""}`;
    // A setting always has a value, and so does a field that has to be filled in once it is.
    const settled = setting || Boolean(field.required && value);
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
            ? html`data-rich-json="${JSON.stringify(value ?? null)}" data-rich-plugins="${JSON.stringify(textWidgets())}" data-rich-blocks="${JSON.stringify(options.site?.blocks?.() ?? [])}"`
            : ""
        }>${docToMarkdown(value)}</textarea>
          <p class="muted md-help">Write in Markdown: **bold**, *italic*, ## heading, - list, [link](https://…), footnotes[^1].
            A YouTube link alone on its line shows the video.
            To place an image, or for a callout, banner or
            row of features, see <a href="https://contentflurry.com/guides/writing-and-publishing#blocks" target="_blank" rel="noopener">the guide</a>.</p>
          <p class="muted">${
            visual
              ? html`<a href="?markdown">Edit as Markdown instead</a> (save first: unsaved changes are lost)`
              : html`<a href="?">Use the visual editor</a> (save first: unsaved changes are lost)`
          }</p>${help}</div>`;
      case "boolean":
        // The empty one is sent too, so leaving it off still says "no".
        return html`<div class="field"><input type="hidden" name="${name}" value="" /><label class="toggle"><input type="checkbox" id="${id}" name="${name}" value="true" ${value ? "checked" : ""} /> ${title}</label>${help}</div>`;
      case "choice": {
        const choices = Object.entries(field.choices);
        if (field.many) {
          const picked: unknown[] = Array.isArray(value) ? value : [];
          const about = field.explained ?? {};
          const box = ([id, words]: [string, string]) =>
            html`<label class="check"><input type="checkbox" name="${name}" value="${id}" ${picked.includes(id) ? "checked" : ""} /> ${about[id] ? html`<span><strong>${words}</strong>${about[id].help ? html` <span class="muted">${about[id].help}</span>` : ""}</span>` : words}</label>`;
          const groups = Map.groupBy(choices, ([id]) => about[id]?.group ?? "");
          return html`<fieldset class="field checks ${field.explained ? "described" : ""}"><legend>${title}</legend>${help}<input type="hidden" name="${name}" value="" />${[...groups].map(([group, some]) => html`${group ? html`<h3>${group}</h3>` : ""}${some.map(box)}`)}</fieldset>`;
        }
        // A few are shown side by side, when one of them is always chosen.
        if (
          typeof value === "string" &&
          choices.length <= 4 &&
          Object.hasOwn(field.choices, value) &&
          settled
        )
          return html`<div class="field"><span class="label">${title}</span>${segmented(name, title, choices, value)}${help}</div>`;
        return html`<div class="field">${lbl}<select id="${id}" name="${name}">${settled ? "" : html`<option value=""></option>`}${choices.map(
          ([id, words]) =>
            html`<option value="${id}" ${id === value ? "selected" : ""}>${words}</option>`,
        )}</select>${help}</div>`;
      }
      case "reference": {
        const picked: unknown[] = Array.isArray(value) ? value : value ? [value] : [];
        const chosen = new Set(picked);
        // The chosen ones come first, in their saved order, so the list keeps that order.
        const rank = (id: string) => (chosen.has(id) ? picked.indexOf(id) : picked.length);
        const offered = broker.choices(me(), field.to);
        // Where to add one when there's nothing to pick: the first type it links to.
        const first = linksTo(field)[0] ?? "";
        // Something picked by someone who can see more stays picked when this form is saved.
        const known = new Set(offered.map((o) => o.id));
        const hiddenPicks = picked
          .filter((x): x is string => typeof x === "string" && !known.has(x))
          .map((x) => ({ id: x, name: `A ${singular(first)} you can't see` }));
        const options = [...hiddenPicks, ...offered]
          .map((o, i) => ({ o, i }))
          .sort((a, b) => rank(a.o.id) - rank(b.o.id) || a.i - b.i)
          .map(({ o }) => o);
        // An empty list is a dead end, so say where its choices come from instead.
        if (!options.length) {
          const one = singular(first);
          const what = [plural(first).toLowerCase(), `${/^[aeiou]/.test(one) ? "an" : "a"} ${one}`];
          return html`<div class="field"><span class="label">${field.label ?? label(name)}${field.required ? " *" : ""}</span>${
            field.many ? "" : html`<input type="hidden" name="${name}" value="" />`
          }<small class="muted">No ${what[0]} to pick from yet. ${
            broker.mayCreate(me(), first)
              ? html`<a href="/admin/new/${first}">Add ${what[1]}</a>, then choose it here.`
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
        // Money is typed as 12.50 and saved as 1250, with its currency beside the box (D-210).
        if (field.currency)
          return html`<div class="field">${lbl}<span class="money"><span class="muted" aria-hidden="true">${field.currency}</span><input id="${id}" name="${name}" inputmode="decimal" autocomplete="off" value="${typeof value === "number" ? moneyText(value, field.currency) : ""}" placeholder="0.00" aria-describedby="${id}-currency" ${req} /></span><small class="visually-hidden" id="${id}-currency">In ${field.currency}</small>${help}</div>`;
        return html`<div class="field">${lbl}<input type="number" id="${id}" name="${name}" value="${value ?? ""}" ${field.min === undefined ? "" : html`min="${field.min}"`} ${field.max === undefined ? "" : html`max="${field.max}"`} step="${field.step ?? (field.int ? 1 : "any")}" ${req} />${help}</div>`;
      case "slug":
        // Until it's live or someone chooses another, the script keeps it like the title. Saved
        // empty, the site makes one from that.
        return html`<div class="field">${lbl}<input id="${id}" name="${name}" value="${String(value ?? "")}" autocomplete="off" spellcheck="false" autocapitalize="none" ${following ? html`data-follows="f-${following}" placeholder="made-from-the-${label(following).toLowerCase()}"` : req} />${help}</div>`;
      case "media":
        if (!field.many) return mediaInput(id, name, field, value, help);
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      case "json":
        return html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="4" class="mono">${value === undefined || value === null ? "" : JSON.stringify(value, null, 2)}</textarea>${help}</div>`;
      default: {
        if (field.kind === "text" && field.format === "timeZone")
          return html`<div class="field">${lbl}${zonePicker(id, name, value)}${help}</div>`;
        if (field.kind === "url")
          return html`<div class="field">${lbl}<input type="url" id="${id}" name="${name}" value="${String(value ?? "")}" placeholder="${field.placeholder ?? ""}" ${field.maxLength ? html`maxlength="${field.maxLength}"` : ""} ${field.https ? html`pattern="https://.*" title="An address that starts with https://"` : ""} autocomplete="off" spellcheck="false" ${req} />${help}</div>`;
        if (field.kind !== "text")
          return html`<div class="field">${lbl}<input id="${id}" name="${name}" value="${String(value ?? "")}" ${req} />${help}</div>`;
        const box = html`${field.maxLength ? html`maxlength="${field.maxLength}"` : ""} placeholder="${field.placeholder ?? ""}" ${req}`;
        return field.multiline
          ? html`<div class="field">${lbl}<textarea id="${id}" name="${name}" rows="3" ${box}>${String(value ?? "")}</textarea>${help}</div>`
          : html`<div class="field">${lbl}<input id="${id}" name="${name}" value="${String(value ?? "")}" ${box} />${help}</div>`;
      }
    }
  }

  /** A control for each part of a description, filled with what's saved. */
  const formFor = (fields: Readonly<Record<string, FieldDef>>, values: object = {}): Html =>
    html`${Object.entries(fields).map(([name, field]) => fieldInput(name, field, (values as Record<string, unknown>)[name]))}`;

  return {
    formFor,
    fieldShown,
    settingsPicker,
    menuInput,
    postOrderInput,
    typeOrderInput,
    fieldInput,
    mediaInput,
  };
}
