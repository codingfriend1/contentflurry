# Inside ContentFlurry

How the code fits together, for whoever changes it. Each part has a page beside its code, and this one says where to start. Using ContentFlurry, and making themes and plugins, is in the [guides](https://contentflurry.com/guides/what-is-contentflurry).

```mermaid
flowchart TD
  visitor([Visitor]) --> server[Server]
  team([Team]) --> server
  agent([AI agent or tool]) --> server
  claude([Claude desktop app]) --> tools[AI tools]
  server --> admin[Admin]
  server --> tools
  server --> render[Renderer]
  render --> theme[/Theme in the sandbox/]
  render --> plugin[/Plugins in the sandbox/]
  admin --> broker
  tools --> broker
  theme -. asks .-> broker
  plugin -. asks .-> broker
  broker{{Broker: who may do what}} --> db[(SQLite and images)]
```

Everything that reads or changes the site goes through one door, the broker, which knows who is asking. Themes and plugins are code we didn't write, so they run in a sandbox and can only ask.

## The parts

| | |
| --- | --- |
| **The core** | |
| [The broker](../packages/core/src/data/README.md) | Reading and changing everything, drafts, versions, the activity log |
| [Access](../packages/core/src/access/README.md) | Roles and permissions |
| [Accounts](../packages/core/src/accounts/README.md) | How the team and the members sign in, with the site's hash and error codes |
| [Proofreading](../packages/core/src/proofreading/README.md) | Is this ready to publish? The owner's rules, in plain words |
| [The site's tables](../packages/core/src/query/README.md) | What each table keeps about people, and what a restore does with it |
| [Content types](../packages/schema/README.md) | Describing kinds of content and settings |
| **The site** | |
| [Server](../packages/server/README.md) | Opening a site, answering requests, timers, reaching other servers |
| [Rendering](../packages/render/README.md) | The sandbox, the cache, pages |
| [Plugins](../packages/plugins/README.md) | Running plugins, and what they may do |
| [Extensions](../packages/server/src/extensions/README.md) | Finding, updating and undoing themes and plugins |
| **Around it** | |
| [Admin](../packages/admin/README.md) | The admin, its [pages](../packages/admin/src/pages/README.md), scripts and editor |
| [AI tools](../packages/mcp/README.md) | What Claude and other agents can do |
| [Desktop extension](../packages/desktop/README.md) | A site inside the Claude app |
| [The command](../packages/cli/src/README.md) | `contentflurry`, and updating a running site |
| [WordPress](../packages/import-wordpress/README.md) | Bringing a site in, and taking one back |
| [Tests](../packages/testing/README.md) | Running and writing them |
| **Libraries** | General parts, in `libraries/`, that know nothing about ContentFlurry |
| [Authentication](../libraries/authentication/README.md) | Who is this? Sign-ins, passkeys, codes by email, and apps that work for someone |
| [Authorization](../libraries/authorization/README.md) | Roles, and what they open: yes, no, or only these records and fields |
| [Backups](../libraries/backups/README.md) | Packing a database, copying files without using space twice, and which old copies may go |
| [Cache](../libraries/cache/README.md) | Keeps what was slow to make until something it was made from changes |
| [Collections](../libraries/collections/README.md) | What an app keeps, described with fields and asked as someone, each request checked |
| [Errors](../libraries/errors/README.md) | Codes, plain messages, fixes, and the answer to send |
| [Images](../libraries/images/README.md) | Smaller copies of an upload, and photos without where they were taken |
| [Jobs](../libraries/jobs/README.md) | What an app does by itself now and then, all ending together when it closes |
| [Limits](../libraries/limits/README.md) | How often each name may do something, such as ten tries a minute |
| [Log](../libraries/log/README.md) | Log lines with secrets hidden, and a list of recent errors |
| [Mail](../libraries/mail/README.md) | One set of words as text and HTML, sent encrypted, never to this computer |
| [Middleware](../libraries/middleware/README.md) | What happens to every request: the visitor's address, the log, compression, https only |
| [Outbound](../libraries/outbound/README.md) | Requests to an address someone typed, never to this computer or its network |
| [Proofreading](../libraries/proofreading/README.md) | Rules of what has to be right in a record, said as sentences and checked against it |
| [Query](../libraries/query/README.md) | Describing tables and asking them questions, in the words permissions use |
| [Sandbox](../libraries/sandbox/README.md) | Runs code you didn't write, with only what you hand it and limits on time and memory |
| [Security](../libraries/security/README.md) | Links that prove themselves, secrets locked before they're stored, and files only one key opens |
| [Storage](../libraries/storage/README.md) | Put, get, list and remove in S3 and storage like it, and help with each provider's form |
| [Text](../libraries/text/README.md) | Markdown to a document and back, HTML made safe, and video addresses |
| [Time zones](../libraries/time-zones/README.md) | Between a moment and what the clock on the wall shows somewhere |
| [Visits](../libraries/visits/README.md) | Where a visit came from and on what device, without keeping who it was |

A library could be used in another app without saying “post”, “theme” or “ContentFlurry”, and a test checks that it never imports from `packages/`. Each is private, so nothing new is published on npm. ContentFlurry's packages put them together and give them what's ours, such as the list of error codes in `packages/core/src/errors/codes.ts`.

What themes and plugins import is in `packages/theme-sdk` and `packages/plugin-sdk`. The built-in ones are in `themes/` and `plugins/`, and are meant to be copied.

## Opening a page

Someone asks for `/blog/hours`.

1. The [server](../packages/server/README.md) works out who's asking: a visitor, a member or someone on the team.
2. The [renderer](../packages/render/README.md) looks for the page in memory. Usually it's there, and that's all.
3. Otherwise the broker finds what lives at that address.
4. The theme draws it in the sandbox. Each thing it reads is noted.
5. Plugins fill their places, the head gets its titles, and the page is kept.

## Publishing one

Someone presses **Publish**. An agent, a key or a schedule takes the same path.

1. The admin calls `broker.publish(me, id)`.
2. The broker asks [their permissions](../packages/core/src/access/README.md) whether one opens it.
3. Every field is checked, then the owner's [rules](../packages/core/src/proofreading/README.md), and plugins may warn.
4. In one step, the version goes live, the address moves, the activity log gets a line, and webhooks and plugins get theirs to send later.
5. The renderer hears what changed, and drops each page that read it.

## A site on disk

```
my-site/
  contentflurry.config.ts   content types, theme, plugins
  plugins/                  plugins of its own
  data/                     or wherever CONTENTFLURRY_DATA_DIR says
    site.db                 everything written, and who may do what
    media/                  images
    backups/
    versions/               ContentFlurry, when it's updated in the admin
```

## Our words for common things

The code uses plain English names, and the usual ones where they fit. Two are worth knowing:

| Here | Usually called | Where |
| --- | --- | --- |
| broker | data access layer | [`core/src/data`](../packages/core/src/data/README.md) |
| principal | whoever is acting: a person, an agent, a plugin or the site itself (the usual security term) | [`access/principal.ts`](../packages/core/src/access/principal.ts) |

## Read next

- [Decisions](decisions.md): what was chosen, and why
- [Roadmap](roadmap.md): what's there, and what's next
- [AGENTS.md](../AGENTS.md): the rules every change keeps
