import type { AskedSingle } from "@contentflurry/collections";
import {
  boolean,
  json,
  type NewRow,
  number,
  oneOf,
  type Row,
  type Single,
  singleOf,
  text,
  time,
} from "@contentflurry/query";
import { f } from "@contentflurry/schema";
import type { Database } from "../data/database.ts";
import { collection, type RecordOf } from "./collection.ts";

// What each part holds, as it did when each was a table of its own.
const parts = {
  members: { joinBy: oneOf("anyone", "added"), helpAddress: text(), waitDays: number() },
  /** Where the business keeps its records, and for how many years, counted from the end of the year. */
  records: { place: text(), years: number() },
  comments: { types: json<string[]>(), approve: oneOf("first", "every") },
  /** How emails about new pages work (D-183). */
  subscribers: {
    types: json<string[]>(),
    place: text(),
    perDay: number(),
    heading: text(),
    intro: text(),
    /** The time of day they go out, such as `08:00`, or "" for a while after each page. */
    sendAt: text(),
    opening: text(),
    footer: text(),
    color: text(),
    logo: boolean(),
    pictures: boolean(),
  },
  /** The account the site sends email through, its password locked. */
  mail: {
    host: text(),
    port: number(),
    username: text(),
    password: text(),
    fromAddress: text(),
    fromName: text(),
    notifyTo: text(),
    topics: json<string[]>(),
    /** Whether people who run the site can sign in by email. */
    signIn: boolean().default(false),
    problem: text().optional(),
    sentAt: time().optional(),
  },
  /** The content delivery network in front of the site (D-129), its token locked. */
  cdn: { zone: text(), token: text(), problem: text().optional() },
  /** Backups kept off the server: where they go, and the key that locks them, never the one that opens them. */
  offsite: {
    endpoint: text(),
    region: text(),
    bucket: text(),
    accessKey: text(),
    secretKey: text(),
    folder: text(),
    recipient: text().optional(),
    pendingRecipient: text().optional(),
    sentName: text().optional(),
    sentAt: time().optional(),
    problem: text().optional(),
  },
};
type Parts = { [K in keyof typeof parts]: Row<(typeof parts)[K]> };
/** What a part has when turning it on leaves it out. Anything else left out is empty. */
const defaults: { [K in keyof Parts]?: Partial<Parts[K]> } = { mail: { signIn: false } };

/**
 * How the site is set up, apart from what visitors see, which is `branding` (D-253). One record, each
 * part empty until it's turned on. A restore treats each part as it always has.
 */
export const settings = collection({
  one: "Settings",
  label: "Settings",
  single: true,
  managedBy: "internal",
  about: "nothing",
  restore: false,
  fields: {
    members: f.json<Parts["members"]>(),
    records: f.json<Parts["records"]>(),
    comments: f.json<Parts["comments"]>(),
    subscribers: f.json<Parts["subscribers"]>(),
    mail: f.json<Parts["mail"]>(),
    cdn: f.json<Parts["cdn"]>(),
    offsite: f.json<Parts["offsite"]>(),
  },
  fieldsAbout: { mail: "mailSettings", cdn: "cdnToken", offsite: "offsite" },
  fieldsRestore: {
    // The business's records come back with the content they're about.
    records: true,
    // Like members themselves: a restore can't undo who may join, unless the site never had members.
    members: "members",
    comments: "members",
    // Its keys are locked with this server's secret, so a new server couldn't open them.
    offsite: "never",
  },
});

type Settings = RecordOf<typeof settings>;

/**
 * One part of the settings, asked like a table of its own: `part(db, "mail")` for the site's own work,
 * or `part(site.asPerson(p).content.settings, "mail")` for someone, which their roles check.
 */
export function part<K extends keyof Parts>(
  from: Pick<Database, "settings"> | Single<Settings> | AskedSingle<Settings>,
  name: K,
) {
  type Value = Parts[K];
  const saved: Single<Settings> = "get" in from ? from : singleOf(from.settings);
  const get = (): Value | null => (saved.get()?.[name] as Value | undefined) ?? null;
  const write = (value: Value | null) => saved.set({ [name]: value } as Partial<Settings>);
  return {
    get,
    /** Turns it on, or replaces it. What's left out is empty, or its default. */
    save: (value: NewRow<(typeof parts)[K]>) => {
      const empty = Object.fromEntries(Object.keys(parts[name]).map((key) => [key, null]));
      write({ ...empty, ...defaults[name], ...value } as Value);
    },
    /** Changes some of what's there. Nothing, when the part isn't turned on. */
    set(change: Partial<Value>) {
      const had = get();
      if (had) write({ ...had, ...change });
    },
    remove: () => write(null),
    /**
     * Stops unless whoever asks may set this part up, before any other step, so someone who may not
     * learns nothing from the answer. Only for a part asked as someone.
     */
    checkChange() {
      if (!("checkChange" in saved)) throw new Error("Only a part asked as someone is checked.");
      (saved as AskedSingle<Settings>).checkChange({ [name]: {} } as Partial<Settings>);
    },
  };
}
