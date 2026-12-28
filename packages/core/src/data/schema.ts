import { schemaOf } from "@contentflurry/query";
import type { Bare } from "./database.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`, which is what `tables.ts` says now. Sites that
// are already there get a change from `upgrades`: append there, and never edit one that shipped.

/**
 * The oldest database that can be brought up to date: 0.32.0's. Only sites that are in use are brought
 * along (D-240), so an older one can't be opened.
 */
export const firstVersion = 104;

/** What changed since `firstVersion`, oldest first. Each makes the next version. */
export const upgrades: readonly (string | ((db: Bare) => void))[] = [
  // 0.33.0: the table comments were in before they were items, which were copied from it in 0.32.0.
  "DROP TABLE comments;",
  // 0.34.0: what visitors see about the site is `branding`, and the tax setting isn't under it.
  (db) => {
    for (const table of ["documents", "saved_views", "custom_fields", "erase_rules"])
      db.exec(`UPDATE ${table} SET type = 'branding' WHERE type = 'site'`);
    db.exec("UPDATE search SET type = 'branding' WHERE type = 'site'");
    const tax = [
      "'settings.site.taxRecordPreservationDays'",
      "'settings.taxRecordPreservationDays'",
    ];
    db.exec(
      `UPDATE erase_rules SET required_preservation_days = ${tax[1]} WHERE required_preservation_days = ${tax[0]}`,
    );
    db.exec(`UPDATE custom_fields SET field = replace(field, ${tax[0]}, ${tax[1]})`);
    // Roles name what they open, so one that opened the site's settings opens branding. Replacing a
    // redirect is changing it, so a role that could add them can change them too, as it always could.
    const roles = db.prepare("SELECT id, permissions FROM roles").all() as {
      id: string;
      permissions: string;
    }[];
    const rename = (t: unknown) => (t === "site" ? "branding" : t);
    for (const { id, permissions } of roles) {
      const changed = (JSON.parse(permissions) as { tables?: unknown[]; can?: unknown[] }[])
        .map((p) => (Array.isArray(p.tables) ? { ...p, tables: p.tables.map(rename) } : p))
        .map((p) =>
          p.tables?.includes("redirects") && p.can?.includes("create") && !p.can.includes("write")
            ? { ...p, can: [...p.can, "write"] }
            : p,
        );
      db.prepare("UPDATE roles SET permissions = ? WHERE id = ?").run(JSON.stringify(changed), id);
    }
    const comments = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'comment_settings'")
      .get();
    const types = (comments ? db.prepare("SELECT types FROM comment_settings").all() : []) as {
      types: string;
    }[];
    for (const { types: had } of types)
      db.prepare("UPDATE comment_settings SET types = ?").run(
        JSON.stringify((JSON.parse(had) as unknown[]).map(rename)),
      );
  },
  // 0.34.0: uses of an ability that a role caps over time (D-254).
  `CREATE TABLE IF NOT EXISTS ability_uses (
  id TEXT NOT NULL,
  ability TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  at TEXT NOT NULL,
  count INTEGER NOT NULL,
  amount INTEGER,
  currency TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS ability_uses_by_ability_at ON ability_uses (ability, at);`,
  // 0.34.0: the settings that were each a table are parts of one record, copied before they go.
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS settings (
      id INTEGER NOT NULL,
      members TEXT,
      records TEXT,
      comments TEXT,
      subscribers TEXT,
      mail TEXT,
      offsite TEXT,
      PRIMARY KEY (id)
    );`);
    const camel = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    const lists = ["types", "topics"];
    const yesNo = ["logo", "pictures", "sign_in"];
    const parts = {
      members: "member_settings",
      records: "record_settings",
      comments: "comment_settings",
      subscribers: "subscriber_settings",
      mail: "mail_settings",
      offsite: "offsite_settings",
    };
    const row: Record<string, string | null> = {};
    const there = (table: string) =>
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    for (const [part, table] of Object.entries(parts)) {
      const had = there(table)
        ? (db.prepare(`SELECT * FROM ${table}`).get() as Record<string, unknown> | undefined)
        : undefined;
      if (!had) {
        row[part] = null;
        continue;
      }
      const { id: _, ...values } = had;
      const value = Object.fromEntries(
        Object.entries(values).map(([name, v]) => [
          camel(name),
          lists.includes(name) && typeof v === "string"
            ? JSON.parse(v)
            : yesNo.includes(name)
              ? v === 1
              : v,
        ]),
      );
      row[part] = JSON.stringify(value);
    }
    db.prepare(
      "INSERT OR IGNORE INTO settings (id, members, records, comments, subscribers, mail, offsite) VALUES (1, ?, ?, ?, ?, ?, ?)",
    ).run(...Object.keys(parts).map((part) => row[part] ?? null));
    for (const table of [...Object.values(parts), "cdn_settings"])
      db.exec(`DROP TABLE IF EXISTS ${table}`);
  },
  // 0.35.0: deleting forever is an ability (D-254), so roles that could delete keep being able to.
  (db) => {
    const roles = db.prepare("SELECT id, permissions FROM roles").all() as {
      id: string;
      permissions: string;
    }[];
    for (const { id, permissions } of roles) {
      const had = JSON.parse(permissions) as { can?: unknown[] }[];
      if (!had.some((p) => p.can?.includes("delete"))) continue;
      const purging = {
        can: ["do"],
        abilities: ["trash.purge"],
        limits: { most: "any", confirm: "none", tell: [] },
      };
      db.prepare("UPDATE roles SET permissions = ? WHERE id = ?").run(
        JSON.stringify([...had, purging]),
        id,
      );
    }
    // Each kind has one order, kept as each item's place (`reorder`), taken from the site's settings. A
    // category's or tag's own order of its posts is folded into that of all posts, keeping each one's posts
    // in their order relative to each other. The old fields stay in their versions.
    const columns = db.prepare("PRAGMA table_info(documents)").all() as { name: string }[];
    if (!columns.some((c) => c.name === "place"))
      db.exec("ALTER TABLE documents ADD COLUMN place INTEGER");
    const live = db
      .prepare(
        `SELECT d.type, v.data FROM documents d JOIN versions v ON v.id = d.published_version_id
          WHERE d.deleted_at IS NULL AND d.type IN ('branding', 'categories', 'tags') ORDER BY d.created_at`,
      )
      .all() as { type: string; data: string }[];
    const ids = (list: unknown) =>
      Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
    const lists = new Map<string, string[]>();
    const series: string[][] = [];
    for (const { type, data } of live) {
      const { orders, postOrder } = JSON.parse(data) as { orders?: unknown; postOrder?: unknown };
      if (type === "branding" && orders && typeof orders === "object")
        for (const [kind, list] of Object.entries(orders)) lists.set(kind, [...new Set(ids(list))]);
      if (ids(postOrder).length) series.push([...new Set(ids(postOrder))]);
    }
    const posts = lists.get("posts") ?? [];
    for (const one of series) {
      // Its posts take the places its posts had, in its order, and any it adds go at the end.
      const slots = one.filter((id) => posts.includes(id)).map((id) => posts.indexOf(id));
      slots.sort((a, b) => a - b);
      for (const id of one) if (!posts.includes(id)) slots.push(posts.push(id) - 1);
      for (const [n, id] of one.entries()) posts[slots[n] as number] = id;
    }
    if (posts.length) lists.set("posts", posts);
    const place = db.prepare("UPDATE documents SET place = ? WHERE id = ? AND type = ?");
    for (const [kind, list] of lists) for (const [n, id] of list.entries()) place.run(n, id, kind);
  },
  // 0.36.0: groups have a permission of their own, so roles that could see or change them still can.
  (db) => {
    const roles = db.prepare("SELECT id, permissions FROM roles").all() as {
      id: string;
      permissions: string;
    }[];
    for (const { id, permissions } of roles) {
      const had = JSON.parse(permissions) as { can?: string[]; tables?: string[] }[];
      const could = (op: string) =>
        had.some((p) => p.tables?.includes("members") && p.can?.includes(op));
      const can = [
        ...(could("see") ? ["see"] : []),
        ...(could("write") ? ["create", "write", "delete"] : []),
      ];
      if (!can.length) continue;
      const groups = { can, tables: ["groups"], fields: ["all"], whose: "any", if: true };
      db.prepare("UPDATE roles SET permissions = ? WHERE id = ?").run(
        JSON.stringify([...had, groups]),
        id,
      );
    }
  },
  // 0.38.0: Cloudflare no longer keeps copies of pages, so its token goes.
  (db) => {
    const columns = db.prepare("PRAGMA table_info(settings)").all() as { name: string }[];
    if (columns.some((c) => c.name === "cdn")) db.exec("ALTER TABLE settings DROP COLUMN cdn");
  },
  // 0.38.0: comments are rows of their own table again, each as it reads now (D-251). The id stays, so
  // links to one and what was imported still fit. Earlier wordings go.
  `CREATE TABLE IF NOT EXISTS comments (
  id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  parent_id TEXT,
  member_id TEXT,
  email TEXT,
  principal_id TEXT,
  staff INTEGER NOT NULL,
  staff_role TEXT CHECK (staff_role IN ('author', 'editor', 'team')),
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'shown', 'removed')),
  at TEXT NOT NULL,
  edited_at TEXT,
  removed_at TEXT,
  tells TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS comments_by_document_id_at ON comments (document_id, at);
CREATE INDEX IF NOT EXISTS comments_by_member_id_at ON comments (member_id, at);
CREATE INDEX IF NOT EXISTS comments_by_status_at ON comments (status, at);
CREATE INDEX IF NOT EXISTS comments_by_email ON comments (email);
INSERT INTO comments
  SELECT d.id, v.data ->> '$.on', v.data ->> '$.replyTo', v.data ->> '$.member', v.data ->> '$.email',
    v.data ->> '$.principal', coalesce(v.data ->> '$.staff', 0), v.data ->> '$.role',
    coalesce(v.data ->> '$.name', ''), v.data ->> '$.text',
    CASE WHEN d.deleted_at IS NOT NULL THEN 'removed'
      WHEN d.published_version_id IS NOT NULL THEN 'shown' ELSE 'waiting' END,
    d.created_at, v.data ->> '$.editedAt', d.deleted_at, v.data ->> '$.tells'
  FROM documents d JOIN versions v ON v.id = coalesce(d.published_version_id, d.draft_version_id)
  WHERE d.type = 'comments' ORDER BY d.created_at, d.rowid;
DELETE FROM versions WHERE document_id IN (SELECT id FROM documents WHERE type = 'comments');
DELETE FROM documents WHERE type = 'comments';`,
];

/** The version of a database that has everything. */
export const latestVersion: number = firstVersion + upgrades.length;

/**
 * The search index. Names are those of what a page links to, such as its categories. An empty index is
 * filled again when the site opens. search_words lists the words in it, for forgiving typos.
 */
const search = `
CREATE VIRTUAL TABLE search USING fts5(
  doc_id UNINDEXED, type UNINDEXED, locale UNINDEXED, title, body, names,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE search_words USING fts5vocab(search, row);
`;

export const schema: string = schemaOf(tables) + search;
