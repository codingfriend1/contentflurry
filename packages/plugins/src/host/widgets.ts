import {
  ContentFlurryError,
  checkSettings,
  inTheText,
  type Principal,
  placeLabel,
  settingValues,
  type ThemePlace,
} from "@contentflurry/core";
import { type FreshPart, freshAt, freshSeconds, unfinished } from "@contentflurry/render";
import type { PluginWidget } from "../definition.ts";
import type { About, Given, Visitor, Where } from "../handler.ts";
import type { Drawing } from "./drawing.ts";
import type { Calling, Running } from "./running.ts";

/** A widget and where it shows now. */
export interface PlacedWidget {
  plugin: string;
  /** The widget's name, with a number after it for each time more that it shows, such as `recent.2`. */
  id: string;
  name: string;
  widget: PluginWidget;
  /** Null when the owner hid it, or hasn't placed it. */
  area: string | null;
  /** What the owner chose for it here. */
  options: Record<string, unknown>;
}

/** How the text names a widget: the plugin alone when that's enough, so it outlives a renamed widget. */
export const textWidgetName = (
  it: { plugin: string; name: string },
  all: readonly { plugin: string }[],
): string =>
  all.filter((x) => x.plugin === it.plugin).length > 1 ? `${it.plugin}/${it.name}` : it.plugin;

/** Whether the owner can place it again: only when the next one can be different. */
export const placesAgain = (widget: PluginWidget): boolean =>
  Object.keys(widget.options).length > 0;
/** Most times one widget shows in the theme's areas. */
const mostPlacements = 20;

/** Says which widget a form is in, so it can be drawn again where it was. */
const cameFrom = (widget: string, path: string | null) =>
  `?${new URLSearchParams({ widget, ...(path === null ? {} : { path }) })}`;

/** What a widget is told about itself: its area, and the owner's choices for it there. */
export const widgetGiven = (
  widget: PluginWidget,
  area: string,
  chosen: Record<string, unknown> = {},
) => ({
  ...settingValues(widget.options, chosen),
  area,
});
/** The id of a widget in the text of a page, where nobody chose anything for it. */
const idInText = (name: string) => `${name}.${inTheText}`;

/** Which of the widgets on the site. */
type Placed = Pick<PlacedWidget, "plugin" | "id">;
const same = (a: Placed, b: Placed) => a.plugin === b.plugin && a.id === b.id;

/** What plugins show on pages, and where the owner put it. */
export class Widgets {
  private readonly host: Running;
  private readonly drawing: Drawing;

  constructor(host: Running, drawing: Drawing) {
    this.host = host;
    this.drawing = drawing;
  }

  /** Every widget the plugins here show, in the order they show, with where the owner wants each. */
  find(): PlacedWidget[] {
    const saved = this.host.broker.widgets.find();
    return [...this.host.installed]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([plugin, { info }]) =>
        Object.entries(info.widgets).flatMap(([name, widget]) =>
          [
            name,
            // A new version may no longer have options, and then one is enough.
            ...(placesAgain(widget) ? saved : [])
              .filter((x) => x.plugin === plugin && x.widget === name && x.id !== name)
              .map((x) => x.id),
          ].map((id) => {
            const at = saved.findIndex((x) => x.plugin === plugin && x.id === id);
            const area = saved[at]?.area ?? widget.start;
            // Nor may it fit where the owner put the old one.
            const fits = !area || (widget.places?.includes(area) ?? true);
            return {
              plugin,
              id,
              name,
              widget,
              area: fits ? area || null : widget.start,
              options: saved[at]?.options ?? {},
              at: at < 0 ? saved.length : at,
            };
          }),
        ),
      )
      .sort((a, b) => a.at - b.at)
      .map(({ at: _, ...placed }) => placed);
  }

  /** What can be put in the text of a page, whether its plugin is on or not. */
  inText(): Pick<PlacedWidget, "plugin" | "name" | "widget">[] {
    return this.find()
      .filter(({ id, name, widget }) => id === name && (widget.places?.includes(inTheText) ?? true))
      .map(({ plugin, name, widget }) => ({ plugin, name, widget }));
  }

  /**
   * HTML for a theme slot from every active plugin that fills it, by name so the order never depends
   * on when each was added. `path` is the page's address, null on an error page. A failing plugin adds nothing, so
   * the page still renders (invariant 8). Tagged `plugin:<name>`, so approving or turning a plugin off
   * refreshes cached pages, and with everything the plugin read, so a change to that does too.
   */
  async draw(
    slot: string,
    path: string | null = null,
    doc: About | null = null,
    /**
     * Widgets someone put in the text of this page, as `plugin/name`. They don't show a second time,
     * unless each can have options of its own.
     */
    inText: ReadonlySet<string> = new Set(),
    visitor: Visitor = null,
  ): Promise<{ html: string; tags: string[]; instead: boolean; fresh: FreshPart[] }> {
    // Pages drawn before a plugin is added or moved here carry no tag of its own, so that refreshes this.
    const tags = new Set(["plugins"]);
    let html = "";
    let instead = false;
    const fresh: FreshPart[] = [];
    for (const { plugin: name, id, name: own, widget, area, options } of this.find()) {
      if (area !== slot) continue;
      tags.add(`plugin:${name}`);
      if (!this.host.isActive(name)) continue;
      if (inText.has(`${name}/${own}`) && !placesAgain(widget)) {
        if (widget.instead) instead = true;
        continue;
      }
      const given = { widget: widgetGiven(widget, slot, options), path, doc, visitor };
      if (widget.fresh || widget.answers) {
        html += freshAt(fresh.length);
        fresh.push(this.freshWidget(name, id, widget, given));
        continue;
      }
      try {
        const drawn = await this.drawing.fragment(name, widget.run, given, tags);
        html += drawn;
        if (drawn && widget.instead) instead = true;
      } catch {
        // Already logged and counted by `call`.
        tags.add(unfinished);
      }
    }
    return { html, tags: [...tags], instead, fresh };
  }

  /**
   * HTML for a widget someone put in the text of a page (D-124). It shows there wherever the owner put
   * it otherwise, also when that's nowhere, with its usual options. Null when there's no such widget,
   * or its plugin is off.
   */
  async drawInText(
    plugin: string,
    name: string | null,
    path: string | null = null,
    doc: About | null = null,
    visitor: Visitor = null,
  ): Promise<{ html: string; tags: string[]; widget: string | null; fresh?: FreshPart }> {
    const tags = new Set(["plugins", `plugin:${plugin}`]);
    const nothing = () => ({ html: "", tags: [...tags], widget: null });
    const it = this.inText().find((x) => x.plugin === plugin && (name === null || x.name === name));
    if (!it || !this.host.isActive(plugin)) return nothing();
    const given = { widget: widgetGiven(it.widget, inTheText), path, doc, visitor };
    const widget = `${plugin}/${it.name}`;
    if (it.widget.fresh || it.widget.answers)
      return {
        html: "",
        tags: [...tags],
        widget,
        fresh: this.freshWidget(plugin, idInText(it.name), it.widget, given),
      };
    try {
      const html = await this.drawing.fragment(plugin, it.widget.run, given, tags);
      return html ? { html, tags: [...tags], widget } : nothing();
    } catch {
      // Already logged and counted by `call`.
      return nothing();
    }
  }

  /**
   * What's inside a widget that answers, as one visitor sees it. Null when there's no such widget, or
   * its plugin is off. With `shown`, that's what it says this time, instead of drawing itself.
   */
  async answer(
    name: string,
    id: string,
    at: Where,
    who: Pick<Calling, "voter" | "member"> = {},
    shown?: unknown,
  ): Promise<string | null> {
    const inText = this.inText().find((x) => x.plugin === name && idInText(x.name) === id);
    const placed = this.find().find((x) => x.plugin === name && x.id === id);
    const widget = (inText ?? placed)?.widget;
    const area = inText ? inTheText : placed?.area;
    if (!widget?.answers || !area || !this.host.isActive(name)) return null;
    const from = cameFrom(id, at.path ?? null);
    return shown === undefined
      ? this.drawing.fragment(
          name,
          widget.run,
          { widget: widgetGiven(widget, area, placed?.options), ...at },
          new Set(),
          { from, ...who },
        )
      : this.drawing.html(name, shown, new Set(), from);
  }

  /**
   * Move a widget to another area, hide it (null), or move it one step within the area it's in. With
   * `before` it goes in front of that one, or last when that's null, also in the area it's in.
   * Steps go past only the widgets that are on, which are the ones the owner sees. One that shows more
   * than once isn't hidden but taken away, except the first.
   */
  move(
    p: Principal,
    which: Placed,
    to: { area: string | null; before?: Placed | null } | "up" | "down",
    places: readonly ThemePlace[],
  ): void {
    const it = this.known(which);
    const area = typeof to === "string" ? it.area : to.area;
    const fits = area === null || (it.widget.places?.includes(area) ?? true);
    if (!fits || (area && typeof to !== "string" && !places.some((x) => x.id === area)))
      throw new ContentFlurryError("CF-PLG016", {
        name: it.plugin,
        place: placeLabel(area ?? "", places),
      });
    if (area === null && it.id !== it.name) {
      const remove = { plugin: it.plugin, id: it.id };
      this.host.broker.widgets.place(p, { remove }, `Took away a widget of ${it.plugin}`);
      return;
    }
    const now = this.find().filter((x) => x.area === area);
    const here = now.filter((x) => !same(x, it));
    const was = now.findIndex((x) => same(x, it));
    let at = here.length;
    if (typeof to === "string") {
      const step = to === "up" ? -1 : 1;
      at = was;
      while (at + step >= 0 && at + step <= here.length) {
        const passed = here[step < 0 ? at - 1 : at];
        at += step;
        if (passed && this.host.isActive(passed.plugin)) break;
      }
    } else if (to.before) {
      const { before } = to;
      const next = here.findIndex((x) => same(x, before));
      if (next >= 0) at = next;
    } else if (to.before === undefined && area === it.area) return;
    if (at === was || (area === null && it.area === null)) return;
    here.splice(at, 0, it);
    this.arrange(
      p,
      area,
      here,
      it,
      area === null
        ? `Hid ${it.plugin} from pages`
        : `${typeof to === "string" ? `Moved ${it.plugin} ${to} in` : `Moved ${it.plugin} ${area === it.area ? "in" : "to"}`} “${placeLabel(area, places)}”`,
    );
  }

  /** Show a widget once more, right after this one and with the same options, to be changed. */
  copy(p: Principal, which: Placed): Placed {
    const it = this.known(which);
    const all = this.find();
    const others = all.filter((x) => x.plugin === it.plugin && x.name === it.name);
    if (!placesAgain(it.widget) || others.length >= mostPlacements)
      throw new ContentFlurryError("CF-PLG021", {
        name: it.plugin,
        reason: placesAgain(it.widget)
          ? `it already shows ${mostPlacements} times`
          : "it has no options, so two would be the same",
      });
    const last = Math.max(...others.map((x) => Number(x.id.slice(it.name.length + 1)) || 1));
    const added = { ...it, id: `${it.name}.${last + 1}` };
    const here = all.filter((x) => x.area === it.area);
    here.splice(here.findIndex((x) => same(x, it)) + 1, 0, added);
    this.arrange(p, it.area, here, added, `Placed ${it.plugin} once more`);
    return { plugin: added.plugin, id: added.id };
  }

  /** Save the options of one widget. Returns what's wrong instead, and saves nothing, when something is. */
  saveOptions(p: Principal, which: Placed, sent: Record<string, unknown>): string[] {
    const it = this.known(which);
    const { changed, problems } = checkSettings(it.widget.options, sent);
    if (!problems.length)
      this.arrange(
        p,
        it.area,
        this.find()
          .filter((x) => x.area === it.area)
          .map((x) => (same(x, it) ? { ...x, options: changed } : x)),
        it,
        `Changed the options of a widget of ${it.plugin}`,
      );
    return problems;
  }

  /** A widget drawn again while its page is kept. What it reads needs no tags: any change redraws it. */
  private freshWidget(
    name: string,
    id: string,
    { run, fresh = freshSeconds.usual, answers = false }: PluginWidget,
    request: Given,
  ): FreshPart {
    const draw = async () => {
      if (!this.host.isActive(name)) return "";
      if (!answers) return this.drawing.fragment(name, run, request, new Set());
      const from = cameFrom(id, request.path ?? null);
      const html = await this.drawing.fragment(name, run, request, new Set(), { from });
      return (
        html &&
        `<div class="cf-answers" aria-live="polite" data-answers="/_p/${name}${from.replaceAll("&", "&amp;")}" data-problem="That didn't work. Check your connection and try again.">${html}</div>`
      );
    };
    // A failure is already logged and counted by `call`.
    return { seconds: fresh, draw: () => draw().catch(() => "") };
  }

  private known(which: Placed): PlacedWidget {
    const it = this.find().find((x) => x.plugin === which.plugin && x.id === which.id);
    if (!it)
      throw new ContentFlurryError("CF-PLG002", {
        name: which.plugin,
        reason: "it isn't installed",
      });
    return it;
  }

  /**
   * Save the order of everything in one area, each with what the owner chose for it. Hidden ones have no
   * order, so then it's only the one that changed.
   */
  private arrange(
    p: Principal,
    area: string | null,
    all: readonly PlacedWidget[],
    changed: Placed,
    summary: string,
  ): void {
    const here = area === null ? all.filter((x) => same(x, changed)) : all;
    const put = here.map(({ plugin, id, name, options }, position) => ({
      plugin,
      id,
      widget: name,
      area: area ?? "",
      position,
      options,
    }));
    this.host.broker.widgets.place(p, { put }, summary);
  }
}
