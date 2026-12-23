import {
  type Broker,
  contrastRatio,
  errorFields,
  type Logger,
  type SubscriberMail,
  type SubscriberSettings,
} from "@contentflurry/core";
import type { NewsItem, Renderer } from "@contentflurry/render";
import { escapeHtml, type Letter } from "../background/mail.ts";
import { confirmLetter, stopLink } from "./subscribe-pages.ts";

/** Where each person's own link to stop goes in. A theme sees this, and never whose email it is. */
const stopHere = "/subscribe/stop?you";
const why = (name: string) => `You get this because you asked ${name} for new posts by email.`;
/** Says only that a visit came from an email, for an owner who counts readers (D-176). */
const fromEmail = "?utm_medium=email&utm_source=subscribers";

interface Site {
  name: string;
  url: string;
}

/**
 * The emails about new pages (D-183): in the site's own look, or drawn by the theme's `email.tsx` if it
 * has one. Everyone gets the same one, apart from the link that stops them.
 */
export class News {
  private readonly options: {
    broker: Broker;
    renderer: Renderer;
    secret: string;
    site: () => Site;
    log: Logger;
  };
  /** The last one drawn, since everyone on the list gets it in a row. */
  private last: { key: string; html: string } | undefined;

  constructor(options: News["options"]) {
    this.options = options;
  }

  /** One person's email. Null when nothing it's about is on the site any more. */
  async letter(mail: SubscriberMail): Promise<Letter | null> {
    const { broker, secret } = this.options;
    const site = this.options.site();
    if (!mail.about) return confirmLetter(mail, { ...site, secret });
    const settings = broker.subscribers.settings();
    const items = this.items(mail.about);
    const [first] = items;
    if (!settings || !first) return null;
    const stop = stopLink(secret, site.url, mail.subscriberId);
    const words = (item: NewsItem) => [item.title, item.description].filter(Boolean);
    const one = items.length === 1;
    return {
      to: mail.to,
      subject: one ? first.title : `${first.title}, and ${items.length - 1} more`,
      paragraphs: [
        ...(settings.opening ? [settings.opening] : []),
        ...(one
          ? words(first)
          : items.map((i) => [...words(i), site.url + i.url + fromEmail].join("\n"))),
      ],
      ...(one ? { link: { label: "Read it", url: site.url + first.url + fromEmail } } : {}),
      after: [why(site.name), ...(settings.footer ? [settings.footer] : [])],
      stop: { label: "Stop these emails", url: stop },
      html: (await this.html(items, settings, site)).replaceAll(
        site.url + stopHere,
        escapeHtml(stop),
      ),
    };
  }

  /** The newest pages they'd hear about, for a preview and a test. */
  private newest(settings: SubscriberSettings): string[] {
    return this.options.renderer.emails.newest(settings.types, 2);
  }

  /** How an email looks now, with images from `origin`. Null when there's nothing to show in it. */
  async preview(origin: string): Promise<string | null> {
    const settings = this.options.broker.subscribers.settings();
    const items = settings ? this.items(this.newest(settings)) : [];
    if (!settings || !items.length) return null;
    return this.html(items, settings, { ...this.options.site(), url: origin });
  }

  /** The same one to the owner. Its link to stop belongs to nobody. */
  test(to: string): Promise<Letter | null> {
    const settings = this.options.broker.subscribers.settings();
    const about = settings ? this.newest(settings) : [];
    return this.letter({ id: "test", subscriberId: "test", to, about });
  }

  private items(ids: readonly string[]): NewsItem[] {
    return ids.flatMap((id) => this.options.renderer.emails.get(id) ?? []);
  }

  private async html(items: NewsItem[], s: SubscriberSettings, site: Site): Promise<string> {
    const { renderer, log } = this.options;
    const key = JSON.stringify([renderer.kept.changes, items, s, site]);
    if (this.last?.key === key) return this.last.html;
    let html: string | null = null;
    try {
      html = await renderer.emails.draw(
        items.map((i) => i.id),
        { opening: s.opening, footer: s.footer, stopUrl: stopHere },
      );
    } catch (err) {
      // They still hear about it, in the site's own look.
      log.error("The theme couldn't draw an email", errorFields(err));
    }
    html = html === null ? ownLook(items, s, site, renderer.site.logo()) : whole(html, site);
    this.last = { key, html };
    return html;
  }
}

/** What the theme drew, made ready to leave the site: full addresses, and always a way to stop. */
function whole(html: string, { url, name }: Site): string {
  const full = html.replace(
    /(\s(?:href|src)=")(\/(?!\/)[^"]*)"/g,
    (_, start: string, path: string) =>
      `${start}${url}${path}${start.includes("href") && !/[?#]/.test(path) ? escapeHtml(fromEmail) : ""}"`,
  );
  const stop = full.includes(url + stopHere) ? "" : stopLine(name, url);
  const inside = /<\/body>/i.test(full)
    ? full.replace(/<\/body>/i, () => `${stop}</body>`)
    : full + stop;
  return /^\s*<!doctype/i.test(inside) ? inside : `<!doctype html>${inside}`;
}

const small = "font-size:14px;color:#5b645f";
const stopLine = (name: string, url: string) =>
  `<p style="${small}">${escapeHtml(why(name))} <a href="${url}${stopHere}" style="color:#5b645f">Stop these emails</a></p>`;
const lines = (text: string) => escapeHtml(text).replaceAll("\n", "<br>");

/** Plain HTML with its styles in it, which is all that every mail app understands. */
function ownLook(
  items: NewsItem[],
  s: SubscriberSettings,
  { name, url }: Site,
  logo: { url: string; alt: string } | null,
): string {
  const ink = contrastRatio(s.color, "#ffffff") >= 4.5 ? "#ffffff" : "#1f2421";
  const head =
    s.logo && logo
      ? // A mail app that hides pictures shows these words.
        `<img src="${escapeHtml(url + logo.url)}" alt="${escapeHtml(name)}" height="48" style="height:48px;width:auto;max-width:100%;border:0;font-size:20px;font-weight:600;color:#1f2421">`
      : `<span style="font-size:20px;font-weight:600;color:#1f2421">${escapeHtml(name)}</span>`;
  const item = (i: NewsItem, n: number) => {
    const link = escapeHtml(url + i.url + fromEmail);
    const tag = items.length === 1 ? "h1" : "h2";
    return `<div style="${n ? "margin-top:32px;padding-top:32px;border-top:1px solid #dfe3e0" : "margin-top:24px"}">${
      s.pictures && i.image
        ? `<a href="${link}"><img src="${escapeHtml(url + i.image.url)}" alt="${escapeHtml(i.image.alt)}" width="552" style="display:block;width:100%;height:auto;border:0;border-radius:8px"></a>`
        : ""
    }<${tag} style="margin:16px 0 8px;font-size:${items.length === 1 ? 26 : 22}px;line-height:1.25"><a href="${link}" style="color:#1f2421;text-decoration:none">${escapeHtml(i.title)}</a></${tag}>${i.description ? `<p style="margin:0 0 16px">${escapeHtml(i.description)}</p>` : ""}<p style="margin:0"><a href="${link}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:${s.color};color:${ink};text-decoration:none">Read it</a></p></div>`;
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${escapeHtml(items[0]?.title ?? name)}</title></head><body style="margin:0;background:#f4f6f4;color:#1f2421;font:16px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:552px;margin:0 auto;padding:24px;background:#ffffff"><p style="margin:0"><a href="${url}/" style="color:#1f2421;text-decoration:none">${head}</a></p>${s.opening ? `<p style="margin:24px 0 0">${lines(s.opening)}</p>` : ""}${items.map(item).join("")}<div style="margin-top:32px;padding-top:16px;border-top:1px solid #dfe3e0">${s.footer ? `<p style="${small}">${lines(s.footer)}</p>` : ""}${stopLine(name, url)}</div></div></body></html>`;
}
