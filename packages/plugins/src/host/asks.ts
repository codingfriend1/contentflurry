import { currencyProblem, formatMoney } from "@contentflurry/collections/formats";
import { isContentFlurryError, isRecord, type Principal, storageTag } from "@contentflurry/core";
import type { LoadedPlugin } from "../definition.ts";
import type { RequestBudget, Services } from "../services.ts";
import { ContentAsks } from "./content.ts";
import { PeopleAsks } from "./people.ts";
import {
  type Asking,
  given,
  mistake,
  needing,
  notInWidget,
  notWhileWaiting,
  type Running,
  systemPrincipal,
} from "./running.ts";
import { VisitorAsks } from "./visitor.ts";

/** Events a handler can send other plugins in one call. */
const maxSends = 20;

/** What a plugin calls what it asks the site for. */
const saidAs = (fn: string): string =>
  ({
    recall: "user.get",
    remember: "user.set",
    member: "user.me",
    counts: "counts.get",
    stored: "storage.get",
    store: "storage.set",
    adjust: "changing counts",
    connected: "asking whether a service is connected",
    send: "events.send",
  })[fn] ?? fn;

/** Words, or none when it's something else. */
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** What's in a table by that name. A plugin can send any name, such as `constructor`. */
const own = <T>(table: Record<string, T>, name: string): T | undefined =>
  Object.hasOwn(table, name) ? table[name] : undefined;

type Ask = (by: Asking, args: unknown) => unknown;

/** Everything a plugin can ask the site for while a handler runs. Each is checked as the plugin's own. */
export class Asks {
  private readonly host: Running;
  readonly content: ContentAsks;
  readonly people: PeopleAsks;
  private readonly visitor: VisitorAsks;

  constructor(host: Running) {
    this.host = host;
    this.content = new ContentAsks(host);
    this.people = new PeopleAsks(host);
    this.visitor = new VisitorAsks(host);
  }

  /** Do what a handler asks for. */
  answer(fn: string, args: unknown, by: Asking): unknown {
    const ask = own(this.looks, fn) ?? own(this.does, fn);
    if (!ask) throw mistake(`Unknown host function ${fn}`);
    return ask(by, args);
  }

  /** For a check before publishing, which can only look. */
  look(fn: string, args: unknown, p: Principal): unknown {
    const ask = own(this.looks, fn);
    if (!ask)
      throw mistake(`A check before publishing can only read, so ${saidAs(fn)} doesn't work here.`);
    return ask({ p }, args);
  }

  /** What anything can ask, whatever waits for it. */
  private readonly looks: Record<
    string,
    (by: Pick<Asking, "p" | "tags">, args: unknown) => unknown
  > = {
    branding: ({ tags }) => {
      tags?.add("type:branding");
      const { broker } = this.host;
      const ask = { limit: 1, locale: broker.defaultLocale };
      return broker.find(systemPrincipal, "branding", ask)[0]?.data ?? {};
    },
    media: ({ p, tags }, args) => {
      const id = text(given(args).id);
      tags?.add(`media:${id}`);
      return this.picture(p, id);
    },
    money: (_, args) => {
      const { amount, currency } = given(args);
      if (currencyProblem(text(currency)) || !Number.isSafeInteger(amount))
        throw mistake('money takes a whole amount and a currency, such as money(1250, "USD").');
      return formatMoney(amount as number, text(currency));
    },
    log: ({ p }, args) => {
      const message = text(given(args).message).slice(0, 1000);
      this.host.log?.info("Plugin log", { plugin: p.name, message });
      return null;
    },
  };

  /** What only a handler can ask. What changes something refuses while a page waits. */
  private readonly does: Record<string, Ask> = {
    content: ({ p, still, tags }, args) =>
      this.content.call(
        p,
        args,
        still ? { read: "A page that's being drawn", ...(tags ? { tags } : {}) } : {},
      ),
    insights: (by, args) => {
      const { verb, ask } = given(args);
      if (verb === "record" || verb === "undo" || verb === "recorded")
        return this.visitor.event(by, verb, ask);
      return this.content.insights(by.p, by.tags).call(String(verb), given(ask));
    },
    people: (by, args) => this.people.call(by, args),
    groups: (by, args) => this.people.groups(by, args),
    email: (by, args) => this.people.email(by, args),
    // `user`: whoever sent the form.
    member: (by) => this.people.me(by),
    joinGroups: (by, args) => this.people.join(by, args),
    emailUser: (by, args) =>
      by.member || by.still
        ? this.people.email(by, { ...given(args), to: by.member?.email })
        : false,
    subscribe: (by, args) => {
      const email = given(args).email ?? by.member?.email;
      return this.people.call(by, { kind: "subscribers", verb: "create", ask: { email } });
    },
    recall: (by, args) => this.visitor.remember(by, "recall", args),
    remember: (by, args) => this.visitor.remember(by, "remember", args),
    stored: ({ p, tags }, args) => {
      const key = text(given(args).key);
      tags?.add(storageTag(p.name, key));
      return this.host.broker.storage.get(p, key);
    },
    store: (by, args) => {
      notWhileWaiting(by, saidAs("store"));
      const { key, value } = given(args);
      this.host.broker.storage.set(by.p, key, value);
      return null;
    },
    counts: ({ p }, args) => {
      const { name, ids } = given(args);
      return this.host.broker.counts.read(p, text(name), Array.isArray(ids) ? ids : []);
    },
    adjust: (by, args) => {
      notWhileWaiting(by, "Changing counts");
      const { changes } = given(args);
      return this.host.broker.counts.change(by.p, Array.isArray(changes) ? changes : []);
    },
    connected: (by, args) => {
      const service = String(given(args).service);
      notInWidget(by, `services.${service}.connected`, "the owner connects something");
      const { name, services } = by.info;
      const declared = own(services, service);
      return this.host.outside?.connected(name, service, declared) ?? false;
    },
    send: (by, args) => this.send(by, args),
  };

  private send(by: Asking, args: unknown): null {
    const { p, info } = by;
    if (++by.sent > maxSends) throw mistake(`One call can send ${maxSends} events at most.`);
    const { event, data } = given(args);
    const stop = (why: string): never => {
      throw mistake(why);
    };
    if (typeof event !== "string" || !Object.hasOwn(info.sends, event))
      return stop(`events.send: "${String(event)}" isn't in the plugin's \`sends\`.`);
    const said = isRecord(data) ? data : {};
    const extra = Object.keys(said).find((k) => !Object.hasOwn(info.sends[event]?.data ?? {}, k));
    if (extra)
      return stop(
        `events.send: "${extra}" isn't in what \`sends\` says "${event}" has. Add it there, so the owner knows it's shared.`,
      );
    if (JSON.stringify(said).length > 10_000)
      return stop(`events.send: "${event}" has too much in it.`);
    this.host.onSend(event, said);
    this.host.broker.pluginJobs.say(p, event, said);
    return null;
  }

  private picture(p: Principal, id: string) {
    const image = this.host.broker.images.get(p, id);
    if (!image) return null;
    const { url, alt, width, height, mime, srcset } = image;
    return { id, url, alt, width, height, mime, srcset };
  }

  /**
   * Fetch an image from one of the plugin's services and add it to the media library. The bytes never
   * reach the plugin's sandbox: it gets the image's id. The same picture saved again is the same image.
   */
  async saveImage(
    name: string,
    plugin: LoadedPlugin,
    args: unknown,
    budget: RequestBudget,
    signal: AbortSignal,
    depth: number,
  ): Promise<{
    status: number;
    headers: Record<string, string>;
    image: { id: string; url: string } | null;
  }> {
    const principal = this.host.principalOf(name);
    if (!this.host.broker.may(principal, "create", "images"))
      throw mistake(needing("media.create", "create", "images"));
    const a = isRecord(args) ? args : {};
    const { filename, alt, ...options } = isRecord(a.options) ? a.options : {};
    const answer = await (this.host.outside as Services).fetch(
      name,
      plugin.info.services,
      { ...a, options },
      budget,
      signal,
      true,
    );
    const { status, headers, bytes } = answer;
    if (status !== 200 || !bytes) return { status, headers, image: null };
    const named = typeof filename === "string" && filename.trim() ? filename : String(a.path);
    try {
      const media = this.host.broker.pluginJobs.causedBy(name, depth, () =>
        this.host.broker.images.create(principal, {
          bytes,
          filename: (named.split(/[?#]/)[0] ?? "").split("/").filter(Boolean).at(-1) ?? "image",
          ...(typeof alt === "string" ? { alt } : {}),
        }),
      );
      return { status, headers, image: this.picture(systemPrincipal, media.id) };
    } catch (err) {
      if (isContentFlurryError(err)) throw mistake(`media.create: ${err.message}`);
      throw err;
    }
  }
}
