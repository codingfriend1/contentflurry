import { schemaOf } from "@contentflurry/query";
import { aiHelperRoles } from "./ai-helper-roles.ts";
import { commentsAsItems } from "./comments-as-items.ts";
import type { Bare } from "./database.ts";
import { approvalsAsRoles } from "./plugin-approvals.ts";
import { freeItemWords, pluralNames } from "./plural-names.ts";
import { tables } from "./tables.ts";

// The site's database. A new site starts with `schema`, which is what `tables.ts` says now. Sites that
// are already there get a change from `upgrades`: append there, and never edit one that shipped.

/** The oldest database that can be brought up to date: 0.6.0's. One with a lower number can't be opened. */
export const firstVersion = 75;

/** What changed since `firstVersion`, oldest first. Each makes the next version. */
export const upgrades: readonly (string | ((db: Bare) => void))[] = [
  // 0.7.0: counting how often pages are read.
  `
CREATE TABLE view_settings (
  id INTEGER NOT NULL,
  since TEXT NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE views (
  id TEXT NOT NULL,
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  document_id TEXT,
  seconds INTEGER NOT NULL,
  depth INTEGER NOT NULL,
  read INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('direct', 'internal', 'search', 'social', 'ai', 'email', 'referral')),
  site TEXT NOT NULL,
  campaign TEXT NOT NULL,
  came_from TEXT NOT NULL,
  device TEXT NOT NULL CHECK (device IN ('phone', 'tablet', 'computer')),
  PRIMARY KEY (id)
);
CREATE INDEX views_by_day ON views (day);
CREATE INDEX views_by_document_id ON views (document_id);
CREATE TABLE views_left_out (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('robot', 'many')),
  count INTEGER NOT NULL,
  PRIMARY KEY (day, path, reason)
);
CREATE TABLE popularity (
  document_id TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  reads INTEGER NOT NULL DEFAULT 0,
  most_read INTEGER NOT NULL DEFAULT 0,
  most_liked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id)
);`,
  // 0.7.0: people who get new posts by email.
  `
CREATE TABLE subscriber_settings (
  id INTEGER NOT NULL,
  types TEXT NOT NULL,
  place TEXT NOT NULL,
  per_day INTEGER NOT NULL,
  heading TEXT NOT NULL,
  intro TEXT NOT NULL,
  footer TEXT NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE subscribers (
  id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  added_at TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  confirmed_at TEXT,
  PRIMARY KEY (id)
);
CREATE TABLE mailings (
  document_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('off', 'waiting', 'sending', 'sent')),
  starts_at TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id)
);
CREATE TABLE subscriber_mail (
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  next_at TEXT,
  done_at TEXT,
  problem TEXT,
  subscriber_id TEXT NOT NULL,
  document_id TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX subscriber_mail_by_subscriber_id ON subscriber_mail (subscriber_id);
CREATE INDEX subscriber_mail_by_document_id ON subscriber_mail (document_id);
CREATE INDEX subscriber_mail_by_next_at ON subscriber_mail (next_at);
CREATE TABLE subscriber_hours (
  hour TEXT NOT NULL,
  sent INTEGER NOT NULL,
  PRIMARY KEY (hour)
);`,
  // 0.8.0: their look and time, and several pages in one email. What was on its way isn't sent.
  `
CREATE TABLE before_settings AS SELECT * FROM subscriber_settings;
CREATE TABLE before_mailings AS SELECT * FROM mailings;
DROP TABLE subscriber_settings;
DROP TABLE mailings;
DROP TABLE subscriber_mail;
CREATE TABLE subscriber_settings (
  id INTEGER NOT NULL,
  types TEXT NOT NULL,
  place TEXT NOT NULL,
  per_day INTEGER NOT NULL,
  heading TEXT NOT NULL,
  intro TEXT NOT NULL,
  send_at TEXT NOT NULL,
  opening TEXT NOT NULL,
  footer TEXT NOT NULL,
  color TEXT NOT NULL,
  logo INTEGER NOT NULL,
  pictures INTEGER NOT NULL,
  PRIMARY KEY (id)
);
CREATE TABLE mailings (
  document_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('off', 'waiting', 'sending', 'sent')),
  starts_at TEXT NOT NULL,
  email TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id)
);
CREATE TABLE subscriber_mail (
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  next_at TEXT,
  done_at TEXT,
  problem TEXT,
  subscriber_id TEXT NOT NULL,
  email TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX subscriber_mail_by_subscriber_id ON subscriber_mail (subscriber_id);
CREATE INDEX subscriber_mail_by_email ON subscriber_mail (email);
CREATE INDEX subscriber_mail_by_next_at ON subscriber_mail (next_at);
INSERT INTO subscriber_settings
  SELECT id, types, place, per_day, heading, intro, '', '', footer, '#2f6f5e', 1, 1 FROM before_settings;
INSERT INTO mailings
  SELECT document_id, status, starts_at, NULL, total, sent FROM before_mailings;
DROP TABLE before_settings;
DROP TABLE before_mailings;`,
  // 0.10.0: how many hearts a page has, for themes.
  `
ALTER TABLE popularity RENAME TO before_popularity;
CREATE TABLE popularity (
  document_id TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  reads INTEGER NOT NULL DEFAULT 0,
  most_read INTEGER NOT NULL DEFAULT 0,
  most_liked INTEGER NOT NULL DEFAULT 0,
  votes TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (document_id)
);
INSERT INTO popularity
  SELECT document_id, views, reads, most_read, most_liked, '{}' FROM before_popularity;
DROP TABLE before_popularity;`,
  // 0.13.0: what a site calls a kind of content.
  `
CREATE TABLE type_called (
  type TEXT NOT NULL,
  one TEXT NOT NULL,
  many TEXT NOT NULL,
  PRIMARY KEY (type)
);`,
  // 0.13.0: when what an item says last changed, apart from when it was saved.
  "ALTER TABLE versions ADD COLUMN edited_at TEXT;",
  // 0.14.0: the secret a service signs what it sends a plugin with.
  "ALTER TABLE plugin_services ADD COLUMN signing_key TEXT;",
  // 0.14.0: numbers plugins keep, such as stock.
  `
CREATE TABLE plugin_counts (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (plugin, name, key)
);`,
  // 0.14.0: what plugins keep for visitors, such as a cart.
  `
CREATE TABLE plugin_remembered (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  visitor TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (plugin, name, visitor)
);
CREATE INDEX plugin_remembered_by_expires_at ON plugin_remembered (expires_at);`,
  // 0.14.0: emails plugins send people who gave them their address.
  `
CREATE TABLE plugin_mail (
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  next_at TEXT,
  done_at TEXT,
  problem TEXT,
  plugin TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  why TEXT NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX plugin_mail_by_email ON plugin_mail (email);
CREATE INDEX plugin_mail_by_next_at ON plugin_mail (next_at);`,
  // 0.14.0: member levels, and pages kept for one.
  `
ALTER TABLE documents ADD COLUMN level TEXT;
CREATE TABLE member_levels (
  email TEXT NOT NULL,
  level TEXT NOT NULL,
  until TEXT,
  by TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (email, level)
);`,
  // 0.14.0: purchase records keep what the law needs after someone is erased.
  `
CREATE TABLE held_for_tax (
  document_id TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (document_id)
);
CREATE TABLE record_settings (
  id INTEGER NOT NULL,
  place TEXT NOT NULL,
  years INTEGER NOT NULL,
  PRIMARY KEY (id)
);`,
  // 0.15.0: posts, pages, categories, tags and menus are called by their plural names.
  (db) => {
    pluralNames(db);
    freeItemWords(db);
  },
  // 0.15.0: staff who share roles are a team. Members are in groups.
  `
ALTER TABLE "groups" RENAME TO teams;
ALTER TABLE group_members RENAME TO team_members;
ALTER TABLE team_members RENAME COLUMN group_id TO team_id;
ALTER TABLE invites RENAME COLUMN group_ids TO team_ids;
DROP INDEX group_members_by_principal_id;
CREATE INDEX team_members_by_principal_id ON team_members (principal_id);`,
  // 0.15.0: a member's levels are groups they're in.
  `
CREATE TABLE "groups" (
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  what TEXT NOT NULL DEFAULT '',
  join_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (name)
);
ALTER TABLE member_levels RENAME TO group_members;
ALTER TABLE group_members RENAME COLUMN level TO in_group;
UPDATE group_members SET in_group = replace(in_group, '/', ':');
ALTER TABLE documents RENAME COLUMN level TO for_group;
UPDATE documents SET for_group = replace(for_group, '/', ':') WHERE for_group IS NOT NULL;`,
  // 0.15.0: plugins keep people of their own kinds.
  `
CREATE TABLE users (
  kind TEXT NOT NULL,
  email TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  added_at TEXT NOT NULL,
  until TEXT NOT NULL,
  PRIMARY KEY (kind, email)
);
CREATE INDEX users_by_email ON users (email);
`,
  // 0.15.0: plugins email everyone of a kind. One that could email the owner still can.
  `
ALTER TABLE plugin_mail ADD COLUMN person TEXT;
CREATE TABLE mail_stops (
  plugin TEXT NOT NULL,
  email TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (plugin, email)
);
UPDATE plugins SET approved = replace(approved, '"email:send"', '"people:email:owner"');
`,
  // 0.15.0: widgets go by their names, which for our own plugins aren't where they start any more, and
  // the owner chooses options for each.
  `
CREATE TABLE placed_widgets (
  plugin TEXT NOT NULL,
  id TEXT NOT NULL,
  widget TEXT NOT NULL,
  area TEXT NOT NULL,
  position INTEGER NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (plugin, id)
);
INSERT INTO placed_widgets (plugin, id, widget, area, position)
  SELECT plugin, name, name, place, position FROM (SELECT *, CASE plugin || '/' || slot
    WHEN 'contact/footer' THEN 'form'
    WHEN 'mailchimp/footer' THEN 'form'
    WHEN 'reactions/article.end' THEN 'ask'
    WHEN 'reactions/content' THEN 'best'
    WHEN 'related-posts/article.end' THEN 'related'
    ELSE slot END AS name FROM plugin_places);
DROP TABLE plugin_places;
UPDATE versions SET data = replace(data, '"plugin":"contact","piece":"footer"', '"plugin":"contact","piece":"form"')
  WHERE instr(data, '"plugin":"contact","piece":"footer"');
UPDATE versions SET data = replace(data, '"plugin":"mailchimp","piece":"footer"', '"plugin":"mailchimp","piece":"form"')
  WHERE instr(data, '"plugin":"mailchimp","piece":"footer"');
UPDATE versions SET data = replace(data, '"plugin":"reactions","piece":"article.end"', '"plugin":"reactions","piece":"ask"')
  WHERE instr(data, '"plugin":"reactions","piece":"article.end"');
UPDATE versions SET data = replace(data, '"plugin":"reactions","piece":"content"', '"plugin":"reactions","piece":"best"')
  WHERE instr(data, '"plugin":"reactions","piece":"content"');
UPDATE versions SET data = replace(data, '"plugin":"related-posts","piece":"article.end"', '"plugin":"related-posts","piece":"related"')
  WHERE instr(data, '"plugin":"related-posts","piece":"article.end"');
`,
  // 0.15.0: every total about an item in one place, and the Reactions plugin's in the plural.
  `
ALTER TABLE popularity DROP COLUMN most_read;
ALTER TABLE popularity DROP COLUMN most_liked;
ALTER TABLE popularity DROP COLUMN votes;
ALTER TABLE popularity ADD COLUMN shown TEXT NOT NULL DEFAULT '{}';
CREATE TABLE tallies (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  day TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (plugin, name, document_id, day)
);
UPDATE votes SET name = name || 's' WHERE plugin = 'plugin:reactions' AND name IN ('heart', 'like');
UPDATE plugins SET approved = replace(replace(replace(approved,
  '"votes:heart:hearts"', '"votes:hearts:Hearts"'),
  '"votes:like:likes"', '"votes:likes:Likes"'),
  '"votes:stars:stars"', '"polls:stars:Stars"') WHERE name = 'reactions';
`,
  // 0.15.0: small things a plugin keeps for itself.
  `
CREATE TABLE plugin_storage (
  plugin TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin, key)
);
`,
  // 0.15.0: themes are written another way. One changed in the admin would take the whole site down, so
  // the site goes back to the theme it came with. The old version stays in the list.
  `
UPDATE extension_versions SET status = 'retired' WHERE kind = 'theme' AND status = 'active';
`,
  // 0.20.0: a plugin's permissions are written as a role's are, and the owner can keep it within a role.
  "ALTER TABLE plugins ADD COLUMN role TEXT;",
  approvalsAsRoles,
  // 0.22.0: a field can be preserved for some days too, and not only for tax, and the owner can change
  // how long each is kept.
  `
ALTER TABLE held_for_tax RENAME TO erase_requests;
CREATE TABLE erase_rules (
  type TEXT NOT NULL,
  field TEXT NOT NULL,
  auto_erase_after_days INTEGER NOT NULL,
  required_preservation_days TEXT NOT NULL,
  PRIMARY KEY (type, field)
);
`,
  // 0.24.0: what plugins keep gets new names when each one loads (see PluginKinds). Nothing changes here,
  // but this has the site backed up first.
  "",
  // 0.26.0: votes, polls and tallies are all events, each with a day. Theirs isn't known, so it's empty.
  // What was brought over from another site was a row for each, called `old-1`, and is one number now.
  // "likes" counts every heart and the like, so the thumbs up in Reactions has a name of its own.
  `
CREATE TABLE events (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  day TEXT NOT NULL,
  part TEXT NOT NULL,
  choice TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (plugin, name, document_id, day, part, choice)
);
CREATE TABLE event_marks (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  mark TEXT NOT NULL,
  choice TEXT NOT NULL,
  value INTEGER NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (plugin, name, document_id, mark)
);
CREATE INDEX event_marks_by_mark ON event_marks (mark);
CREATE TABLE day_marks (
  id INTEGER NOT NULL,
  since TEXT NOT NULL,
  PRIMARY KEY (id)
);
UPDATE votes SET name = 'thumbs' WHERE plugin = 'plugin:reactions' AND name = 'likes';
UPDATE plugins SET approved = replace(approved, '"votes:likes:Likes"', '"votes:thumbs:Likes"') WHERE name = 'reactions';
INSERT INTO events (plugin, name, document_id, day, part, choice, value)
  SELECT plugin, name, document_id, day, '', '', value FROM tallies;
INSERT INTO events (plugin, name, document_id, day, part, choice, value)
  SELECT plugin, name, document_id, CASE WHEN voter GLOB 'old-[0-9]*' AND length(voter) < 22 THEN 'old' ELSE '' END AS day, '', '', COUNT(*)
  FROM votes GROUP BY plugin, name, document_id, day;
INSERT INTO events (plugin, name, document_id, day, part, choice, value)
  SELECT plugin, name, document_id, CASE WHEN voter GLOB 'old-[0-9]*' AND length(voter) < 22 THEN 'old' ELSE '' END AS day, 'choice', value, COUNT(*)
  FROM votes WHERE value <> 'yes' OR EXISTS (SELECT 1 FROM plugins p WHERE 'plugin:' || p.name = votes.plugin AND instr(p.approved, '"polls:' || votes.name || ':'))
  GROUP BY plugin, name, document_id, day, value;
INSERT INTO event_marks (plugin, name, document_id, mark, choice, value)
  SELECT plugin, name, document_id, voter, CASE WHEN value = 'yes' AND NOT EXISTS (SELECT 1 FROM plugins p WHERE 'plugin:' || p.name = votes.plugin AND instr(p.approved, '"polls:' || votes.name || ':')) THEN '' ELSE value END, 1
  FROM votes WHERE NOT (voter GLOB 'old-[0-9]*' AND length(voter) < 22);
DROP TABLE votes;
DROP TABLE tallies;
UPDATE plugins SET approved = (SELECT json_group_array(
  CASE WHEN value GLOB 'insights:*' THEN 'insights:' || substr(value, 10, instr(substr(value, 10), ':')) || substr(value, 9 + instr(substr(value, 10), ':'))
    WHEN value GLOB 'votes:*' OR value GLOB 'polls:*' THEN 'insights:' || substr(value, 7, instr(substr(value, 7), ':')) || 'browser' || substr(value, 6 + instr(substr(value, 7), ':'))
    ELSE value END) FROM json_each(plugins.approved))
  WHERE instr(approved, '"insights:') OR instr(approved, '"votes:') OR instr(approved, '"polls:');
ALTER TABLE popularity ADD COLUMN visits INTEGER NOT NULL DEFAULT 0;
UPDATE popularity SET shown = '{}',
  visits = (SELECT COUNT(*) FROM views v WHERE v.document_id = popularity.document_id AND v.source <> 'internal');
`,
  // 0.29.0: the order of all posts joins those of the other types, in the site's `orders`.
  `
UPDATE versions SET data = json_set(data, '$.orders', json_set(
    CASE WHEN json_type(data, '$.orders') = 'object' THEN json(json_extract(data, '$.orders')) ELSE json('{}') END,
    '$.posts', json(json_extract(data, '$.postOrder'))))
  WHERE json_type(data, '$.postOrder') = 'array'
    AND document_id IN (SELECT id FROM documents WHERE type = 'site');
UPDATE versions SET data = json_remove(data, '$.postOrder')
  WHERE json_type(data, '$.postOrder') IS NOT NULL
    AND document_id IN (SELECT id FROM documents WHERE type = 'site');
`,
  // 0.30.0: sign-in links that were opened stay used after a restart.
  `
CREATE TABLE used_links (
  id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (id)
);`,
  // 0.32.0: people fields, such as a plan the site sets for someone. AI helpers keep what they could do.
  // Comments become items, kept like the rest of the content. AI apps can connect with OAuth.
  (db) => {
    db.exec("ALTER TABLE principals ADD COLUMN fields TEXT NOT NULL DEFAULT '{}';");
    db.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS connections (
  id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_until TEXT NOT NULL,
  refresh_hash TEXT NOT NULL,
  old_refresh_hash TEXT,
  refresh_until TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (id)
);
CREATE INDEX IF NOT EXISTS connections_by_person_id ON connections (person_id);
CREATE INDEX IF NOT EXISTS connections_by_refresh_hash ON connections (refresh_hash);
CREATE INDEX IF NOT EXISTS connections_by_old_refresh_hash ON connections (old_refresh_hash);`);
    aiHelperRoles(db);
    commentsAsItems(db);
  },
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
