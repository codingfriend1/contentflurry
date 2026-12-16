// The site's database. A new site starts with `schema`. A change to it once people use a release that
// has it goes in `upgrades`, so their sites get it too: append there, and never edit one that shipped.

/** Versions before 0.6.0 counted their own changes, up to 57. Their databases can't be opened. */
export const firstVersion = 58;

/** Statements that bring an existing site up to date, oldest first. A new site runs them too. */
export const upgrades: readonly string[] = [];

export const schema = `
-- People, agents and plugins -----------------------------------------------------------------------

-- Everyone who can do something here, except members. An agent's reach says whether its roles narrow
-- it, and switched_off what it can't do. paused_at and ends_at are for people and agents.
CREATE TABLE principals (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('user','agent','plugin','system')),
  name TEXT NOT NULL,
  -- The name shown on the site, when they chose one (D-138).
  public_name TEXT,
  grants TEXT NOT NULL DEFAULT '[]',
  reach TEXT NOT NULL DEFAULT 'usual',
  switched_off TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  paused_at TEXT,
  ends_at TEXT,
  removed_at TEXT
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  -- When they last proved who they are, which sensitive changes need.
  verified_at TEXT,
  expires_at TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_principal ON sessions (principal_id);
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX passkeys_principal ON passkeys (principal_id);
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  principal_id TEXT,
  name TEXT NOT NULL,
  roles TEXT NOT NULL DEFAULT '[]',
  group_ids TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  -- When the access it gives ends, which is not when the invite does.
  access_ends_at TEXT
);
-- Keys for outside tools. Each is an agent with its own way in: only the key's hash is kept, with who
-- made it, because it can never do more than they can.
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  made_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX api_keys_made_by ON api_keys (made_by);
-- People who were erased, by id only, so restoring an older backup erases them again.
CREATE TABLE erasures (
  principal_id TEXT PRIMARY KEY,
  placeholder TEXT NOT NULL,
  at TEXT NOT NULL,
  documents TEXT NOT NULL DEFAULT '[]',
  media TEXT NOT NULL DEFAULT '[]'
);

-- Who may do what ----------------------------------------------------------------------------------

-- Roles the owner makes. rules are its "Some" sentences: fields and conditions (D-072).
CREATE TABLE roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL,
  rules TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE group_members (
  group_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (group_id, principal_id)
) WITHOUT ROWID;
CREATE INDEX group_members_principal ON group_members (principal_id);
-- A holder is a person, an agent or a group, so there's one list of who has which role.
CREATE TABLE role_holders (
  holder TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (holder, role)
) WITHOUT ROWID;
-- Who an item is shared with. What they may do with it comes from their role's "Shared with them".
CREATE TABLE shares (
  document_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (document_id, principal_id)
) WITHOUT ROWID;
CREATE INDEX shares_principal ON shares (principal_id);
-- Who works with each kind of content: people whose role covers any type ('usual'), or only the owner,
-- admins and roles that name it ('chosen'). A type with no row is new and stays closed.
CREATE TABLE type_access (
  type TEXT PRIMARY KEY,
  choice TEXT NOT NULL,
  agents INTEGER NOT NULL DEFAULT 1,
  decided_at TEXT NOT NULL
) WITHOUT ROWID;
-- Actions someone chose to ask for a passkey before, beyond the ones that always do.
CREATE TABLE sensitive_actions (
  action TEXT PRIMARY KEY,
  decided_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  -- The person an agent was working for.
  for_id TEXT,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- Where a sign-in or refused request came from, shortened (see shortIp).
  ip TEXT
);
CREATE INDEX audit_log_at ON audit_log (at);
CREATE INDEX audit_log_principal ON audit_log (principal_id, at);

-- Content ------------------------------------------------------------------------------------------

-- An agent makes items for the person it works for: created_by is the person, agent_id the agent.
-- audience isn't part of a version, so restoring an old one can't open a private page.
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  locale TEXT NOT NULL,
  status TEXT NOT NULL,
  slug TEXT,
  audience TEXT NOT NULL DEFAULT 'everyone',
  published_version_id TEXT,
  draft_version_id TEXT,
  created_by TEXT NOT NULL,
  agent_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX documents_type_locale ON documents (type, locale, deleted_at);
CREATE UNIQUE INDEX documents_slug ON documents (type, locale, slug) WHERE slug IS NOT NULL AND deleted_at IS NULL;
CREATE TABLE versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  data TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  message TEXT,
  parent_version_id TEXT
);
CREATE INDEX versions_document ON versions (document_id, created_at);
CREATE TABLE refs (
  from_document_id TEXT NOT NULL,
  from_version_id TEXT NOT NULL,
  field_path TEXT NOT NULL,
  to_id TEXT NOT NULL
);
CREATE INDEX refs_to ON refs (to_id);
CREATE INDEX refs_from ON refs (from_version_id);
CREATE TABLE schedules (
  document_id TEXT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
  version_id TEXT NOT NULL,
  publish_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX schedules_due ON schedules (publish_at);
CREATE TABLE routes (
  path TEXT NOT NULL,
  locale TEXT NOT NULL,
  document_id TEXT NOT NULL,
  PRIMARY KEY (path, locale)
);
CREATE TABLE redirects (
  from_path TEXT NOT NULL,
  locale TEXT NOT NULL,
  to_path TEXT NOT NULL,
  status INTEGER NOT NULL DEFAULT 301,
  source TEXT NOT NULL DEFAULT 'auto',
  PRIMARY KEY (from_path, locale)
);
-- Where the owner chose each kind of page to live, such as posts under "articles".
CREATE TABLE addresses (type TEXT PRIMARY KEY, prefix TEXT NOT NULL);
-- The content types as they were when everything saved was last brought in line with them (D-135).
CREATE TABLE fitted_types (id INTEGER PRIMARY KEY CHECK (id = 1), shape TEXT NOT NULL);
CREATE TABLE imports (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  local_id TEXT NOT NULL,
  PRIMARY KEY (source, external_id)
);
-- Searches and filters someone kept for a list (D-133).
CREATE TABLE saved_views (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  shared INTEGER NOT NULL
);
-- Names are those of what a page links to, such as its categories. An empty index is filled again when
-- the site opens. search_words lists the words in it, for forgiving typos.
CREATE VIRTUAL TABLE search USING fts5(
  doc_id UNINDEXED, type UNINDEXED, locale UNINDEXED, title, body, names,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE search_words USING fts5vocab(search, row);

-- What has to be right before something is published (D-112), and rules the owner puts together
-- (D-114), as JSON. origin is who suggested one: "agent", or "plugin:<name>:<rule>" (D-115).
CREATE TABLE publish_rules (type TEXT NOT NULL, rule TEXT NOT NULL, PRIMARY KEY (type, rule));
CREATE TABLE own_rules (
  id TEXT PRIMARY KEY,
  rule TEXT NOT NULL,
  is_on INTEGER NOT NULL,
  origin TEXT,
  waiting INTEGER NOT NULL DEFAULT 0
);

-- Images -------------------------------------------------------------------------------------------

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  alt TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  -- A folder is only a name, so an empty one is gone (D-132).
  folder TEXT NOT NULL DEFAULT '',
  -- The part that stays in view where a design crops it, in percent (D-131).
  focus_x INTEGER NOT NULL DEFAULT 50,
  focus_y INTEGER NOT NULL DEFAULT 50,
  -- Whether anyone with its address can open it, used on a live page or not.
  open INTEGER NOT NULL,
  hash TEXT NOT NULL,
  -- Widths of its resized copies. NULL until they've been tried.
  variants TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX media_hash ON media (hash);

-- Themes and plugins -------------------------------------------------------------------------------

-- base is what a version was made from, as it was then, so a newer one can be told apart from the
-- changes made here. replaces is the version an update took the place of, and source its npm package.
CREATE TABLE theme_versions (
  id TEXT PRIMARY KEY,
  files TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed','active','retired')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  base TEXT,
  replaces TEXT,
  source TEXT
);
CREATE UNIQUE INDEX theme_versions_active ON theme_versions (status) WHERE status = 'active';
CREATE TABLE plugin_versions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  files TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed','active','retired')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  base TEXT,
  replaces TEXT,
  source TEXT
);
CREATE UNIQUE INDEX plugin_versions_active ON plugin_versions (name) WHERE status = 'active';
-- What npm last had of each package someone looked at, so what's added is what was shown (D-105).
CREATE TABLE npm_plugins (
  package TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  files TEXT NOT NULL,
  about TEXT NOT NULL,
  looked_at TEXT NOT NULL
);
-- The same for themes (D-121). Versions of a theme point here for their fonts, so a row stays while one
-- does. approved: someone chose to run this version. listed: the version the Theme page offers.
CREATE TABLE npm_themes (
  package TEXT NOT NULL,
  version TEXT NOT NULL,
  files TEXT NOT NULL,
  fonts TEXT NOT NULL,
  about TEXT NOT NULL,
  looked_at TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  listed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (package, version)
);
CREATE TABLE plugins (
  name TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending','active','disabled')),
  approved TEXT NOT NULL DEFAULT '[]',
  failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL
);
-- Its own table, so it outlasts removing the plugin (D-103).
CREATE TABLE plugin_settings (name TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_at TEXT NOT NULL);
-- Where the owner wants each plugin's pieces (D-122). slot is where the plugin puts a piece by itself,
-- which says which one it is. place is empty for one that's hidden.
CREATE TABLE plugin_places (
  plugin TEXT NOT NULL,
  slot TEXT NOT NULL,
  place TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (plugin, slot)
);
-- Types of plugins that have had pages from the start, so one that stored things in private can't get
-- them (D-140).
CREATE TABLE open_plugin_types (type TEXT PRIMARY KEY);
-- What plugins do by themselves (D-109). A job that worked is deleted, and one with no next_at is one
-- the plugin gave up on. rule is the schedule next_at was worked out from.
CREATE TABLE plugin_jobs (
  id TEXT PRIMARY KEY,
  plugin TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  at TEXT NOT NULL,
  depth INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT,
  problem TEXT
);
CREATE INDEX plugin_jobs_due ON plugin_jobs (next_at) WHERE next_at IS NOT NULL;
CREATE TABLE plugin_schedules (
  plugin TEXT NOT NULL,
  name TEXT NOT NULL,
  rule TEXT NOT NULL,
  next_at TEXT NOT NULL,
  PRIMARY KEY (plugin, name)
);
-- Outside services plugins contact (D-117): the address, the owner's key, locked, and what was asked.
CREATE TABLE plugin_services (
  plugin TEXT NOT NULL,
  service TEXT NOT NULL,
  host TEXT NOT NULL,
  secret_key TEXT,
  PRIMARY KEY (plugin, service)
);
CREATE TABLE plugin_calls (
  id TEXT PRIMARY KEY,
  plugin TEXT NOT NULL,
  service TEXT NOT NULL,
  host TEXT NOT NULL,
  method TEXT NOT NULL,
  at TEXT NOT NULL,
  status INTEGER,
  problem TEXT,
  took INTEGER
);
CREATE INDEX plugin_calls_at ON plugin_calls (plugin, at);

-- Members and comments -----------------------------------------------------------------------------

-- Visitors with an account on the public site, apart from the people who run it (D-087). Codes and
-- sign-ins are stored as hashes.
CREATE TABLE member_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  join_by TEXT NOT NULL,
  help_address TEXT NOT NULL,
  wait_days INTEGER NOT NULL
);
CREATE TABLE members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  codes INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL,
  joined_at TEXT,
  banned_at TEXT
);
CREATE TABLE member_passkeys (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX member_passkeys_of ON member_passkeys (member_id);
CREATE TABLE member_sessions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX member_sessions_of ON member_sessions (member_id);
CREATE TABLE member_codes (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  email TEXT NOT NULL,
  member_id TEXT,
  code TEXT NOT NULL,
  tries INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE member_help (
  member_id TEXT PRIMARY KEY,
  asked_at TEXT NOT NULL,
  ready_at TEXT NOT NULL,
  by_member INTEGER NOT NULL
);
CREATE TABLE member_mail (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  at TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  next_at TEXT NOT NULL
);
-- Comments by members, and answers from people who run the site (D-137). parent_id can point to one
-- that's gone: a page then shows that there was one. staff_role is what they were to the page.
CREATE TABLE comment_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  types TEXT NOT NULL,
  approve TEXT NOT NULL
);
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  parent_id TEXT,
  member_id TEXT,
  principal_id TEXT,
  staff INTEGER NOT NULL,
  staff_role TEXT,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX comments_on ON comments (document_id, status);
CREATE INDEX comments_by ON comments (member_id);
CREATE TABLE comments_closed (document_id TEXT PRIMARY KEY);

-- Outside services ---------------------------------------------------------------------------------

-- A message is saved with the change it's about and sent afterwards, so a restart in between doesn't
-- lose it. next_at is empty once it's done with.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  events TEXT NOT NULL,
  made_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  stopped TEXT
);
CREATE TABLE webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL,
  event TEXT NOT NULL,
  data TEXT NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  next_at TEXT,
  sent_at TEXT,
  problem TEXT
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX webhook_deliveries_of ON webhook_deliveries (webhook_id);
-- The account the site sends email through, its password locked, and messages to the owner that haven't
-- gone out yet. next_at is when the next try is allowed.
CREATE TABLE mail_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  password TEXT NOT NULL,
  from_address TEXT NOT NULL,
  from_name TEXT NOT NULL,
  notify_to TEXT NOT NULL,
  topics TEXT NOT NULL,
  problem TEXT,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT
);
CREATE TABLE mail_waiting (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  path TEXT NOT NULL,
  at TEXT NOT NULL
);
-- The content delivery network in front of the site (D-129), its token locked.
CREATE TABLE cdn_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  zone TEXT NOT NULL,
  token TEXT NOT NULL,
  problem TEXT
);
-- Backups kept off the server: where they go, the key that locks them (never the one that opens them),
-- and the images already there with the newest backup each is in.
CREATE TABLE offsite_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  endpoint TEXT NOT NULL,
  region TEXT NOT NULL,
  bucket TEXT NOT NULL,
  access_key TEXT NOT NULL,
  secret_key TEXT NOT NULL,
  folder TEXT NOT NULL,
  recipient TEXT,
  pending_recipient TEXT,
  sent_name TEXT,
  sent_at TEXT,
  problem TEXT
);
CREATE TABLE offsite_files (
  path TEXT PRIMARY KEY,
  object TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  last_in TEXT NOT NULL
);
-- Looking for new versions of ContentFlurry (D-098). wanted is null until someone has chosen.
CREATE TABLE update_check (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  wanted INTEGER,
  checked_at TEXT,
  latest TEXT,
  problem TEXT
);
`;
