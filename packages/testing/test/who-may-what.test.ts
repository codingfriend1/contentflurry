import { readFileSync } from "node:fs";
import { createLoginLink, sessionCookie } from "@contentflurry/admin";
import { fillMediaSizes } from "@contentflurry/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fill, npmPlugin, npmTheme, type TestSite, testSite } from "../test-site.ts";

// Every page and form of the admin, as each role, with the answer it gives. The list comes from the
// site itself, so a new page shows up here by itself, and a change in who may do what shows in the
// review of `who-may-what.md`. Update that file with `pnpm test who-may-what -u`, and read the change.

const roles = [
  "owner",
  "manager",
  "editor",
  "writer",
  "designer",
  "community",
  "reviewer",
] as const;
type Role = (typeof roles)[number];

interface Route {
  method: string;
  path: string;
}

let base: TestSite;
let now: TestSite;
const ids: Record<string, string> = {};
const cookies = {} as Record<Role | "visitor", string>;

const picture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../examples/demo/images/${name}.webp`, import.meta.url)),
  );

beforeAll(async () => {
  base = await testSite();
  await fill(base);
  const { site, owner } = base;
  const { broker } = site;
  const one = (type: string) =>
    broker.find(owner, type, { limit: 1, drafts: true })[0]?.id as string;
  const person = (name: string, role: Role) =>
    broker.invites.accept(broker.invites.create(owner, { name, roles: [role] }));
  ids.post = one("posts");
  ids.message = one("plugins.contact.message");
  ids.media = broker.images.find(owner)[0]?.id as string;
  ids.member = broker.members.list(owner).members[0]?.id as string;
  ids.comment = broker.comments.list(owner, { show: "waiting" }).comments[0]?.id as string;
  keepsCustomers(base);
  ids.customer = broker.users.create(owner, "shop:customers", "sam@example.com").id;
  ids.trashed = broker.trash.find(owner)[0]?.id as string;
  ids.person = person("Someone", "writer").principal.id;
  ids.key = broker.keys.find(owner)[0]?.id as string;
  ids.theme = broker.extensions.find(owner, "theme")[0]?.id as string;
  ids.plugin = broker.extensions.find(owner, "plugin").find((v) => v.name === "contact")
    ?.id as string;
  broker.kinds.create(owner, "Case study");
  ids.field = broker.fields.create(owner, "posts", { kind: "text", label: "In short" });
  ids.webhook = broker.webhooks.create(owner, {
    name: "Hook",
    url: "https://example.com/hook",
    events: ["content.published"],
  }).id;
  const garlic = broker.find(owner, "posts", { query: { slug: "planting-garlic" } })[0];
  ids.post = garlic?.id as string;
  ids.version = broker.history.find(owner, ids.post).at(-1)?.id as string;
  const draft = (slug: string) =>
    broker.createDraft(owner, "posts", { title: `Draft ${slug}`, slug }).id;
  ids.draft = draft("draft");
  ids.draftVersion = broker.get(owner, ids.draft, { drafts: true }).versionId;
  ids.scheduled = draft("later");
  broker.schedule.publishAt(owner, ids.scheduled, new Date("2099-01-01T00:00:00Z"));
  ids.members = draft("for-members");
  broker.sharing.setAudience(owner, ids.members, "members");
  ids.other = broker.images.create(owner, {
    bytes: picture("bread-dawn"),
    filename: "other.webp",
  }).id;
  broker.images.move(owner, [ids.other], "Old");
  broker.images.tag(owner, [ids.other], { add: ["Garden"] });
  ids.former = person("Former", "writer").principal.id;
  broker.staff.remove(owner, ids.former);
  broker.groups.create(owner, "vip", { label: "VIPs" });
  broker.groups.create(owner, "old", { label: "Old friends" });
  ids.team = broker.teams.create(owner, { name: "Empty", roles: ["writer"], members: [] }).id;
  ids.partRole = broker.roles.create(owner, {
    name: "Parts",
    permissions: [
      { can: ["see"], tables: ["posts"], fields: ["all"], whose: "any", if: true },
      { can: ["create", "write"], tables: ["posts"], fields: ["excerpt"], whose: "any", if: true },
    ],
  }).id;
  ids.role = broker.roles.create(owner, { name: "Helper", permissions: [] }).id;
  ids.rule = broker.rules.save(owner, {
    type: "posts",
    when: [],
    must: [{ field: "title", op: "shorter", value: 60 }],
  });
  ids.backup = broker.backups.find(owner)[0]?.name as string;
  broker.savedViews.save(owner, "posts", { name: "Garlic", query: "q=garlic", shared: true });
  ids.view = broker.savedViews.find(owner, "posts")[0]?.id as string;
  broker.publish(
    owner,
    broker.createDraft(owner, "design", { themeSettings: { harbor: { roomy: true } } }).id,
  );
  cookies.visitor = "";
  for (const role of roles.slice(1))
    cookies[role] = `${sessionCookie}=${person(`The ${role}`, role).session}`;
  const link = new URL(createLoginLink(site.secret, "http://localhost"));
  const signedIn = await site.app.request(link.pathname + link.search);
  cookies.owner = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  site.broker.backups.create(owner);
  const look = await site.app.request(`/admin/roles?edit=${ids.partRole}`, {
    headers: { cookie: cookies.owner },
  });
  ids.mark = /n=0&amp;was=([0-9a-f]{16})/.exec(await look.text())?.[1] as string;
  fillForms();
  // As someone who looked at Claude's page before sending its form.
  await site.app.request("/admin/claude", { headers: { cookie: cookies.owner } });
  // Sizes are made when a site starts, and every copy would make them again.
  await fillMediaSizes(broker);
  now = keepsCustomers(await testSite({ from: base.dir }));
});
afterAll(() => {
  now?.close();
  base?.close();
});

/** As if a plugin called shop kept a list of customers. */
function keepsCustomers(on: TestSite): TestSite {
  on.site.broker.users.kinds = () => [
    { name: "shop:customers", label: "Customers", one: "Customer", days: 30, about: [] },
  ];
  return on;
}

/** A real item for each blank in an address, so nothing is refused only because it isn't there. */
function address({ path }: Route): string {
  const id = [
    [/^\/admin\/(edit|versions|preview|comments-on)\//, ids.post],
    [/^\/admin\/media\//, ids.media],
    [/^\/admin\/members\//, ids.member],
    [/^\/admin\/comments\//, ids.comment],
    [/^\/admin\/trash\//, ids.trashed],
    [/^\/admin\/people\//, ids.person],
    [/^\/admin\/keys\//, ids.key],
    [/^\/admin\/webhooks\//, ids.webhook],
    [/^\/admin\/theme\/gallery\//, "starter"],
    [/^\/admin\/theme\//, ids.theme],
    [/^\/admin\/plugins\/versions\//, ids.plugin],
  ].find(([where]) => (where as RegExp).test(path))?.[1] as string | undefined;
  const type = path.startsWith("/admin/singleton")
    ? "branding"
    : path.startsWith("/admin/collected")
      ? "plugins.contact.message"
      : "posts";
  const action: Record<string, string> = {
    "/admin/staff/:id/:action": "remove",
    "/admin/members/:id/:action": "ban",
    "/admin/comments/:id/:action": "approve",
    "/admin/webhooks/:id/:action": "delete",
    "/admin/email/:action": "test",
    "/admin/cdn/:action": "off",
    "/admin/readers/:action": "on",
  };
  return path
    .replace(/:to\{.*\}/, "on")
    .replace(":id", id ?? "none")
    .replace(":type", type)
    .replace(":name", path.includes("/plugins/add/") ? "reactions" : "contact")
    .replace(":service", "sender")
    .replace(":action", action[path] ?? "none")
    .replace(":area", "settings")
    .replace(":what", "close")
    .replace(":theme", npmTheme)
    .replace(":token", "none")
    .replace(":from", "site");
}

type Fields = Record<string, string | string[] | File>;

/** Pages that need more than an id in their address. */
const pages: Record<string, () => string> = {
  "/admin/api/:group": () => "/admin/api/posts",
  "/admin/people/:kind": () => "/admin/people/shop:customers",
  "/admin/places/:plugin/:id": () => "/admin/places/digest/latest",
  "/admin/staff/:id/erase": () => `/admin/staff/${ids.former}/erase`,
  "/admin/roles/permission": () =>
    `/admin/roles/permission?${new URLSearchParams({ role: ids.partRole as string, n: "0", was: ids.mark as string })}`,
  "/admin/rules/one": () => "/admin/rules/one?type=posts",
  "/admin/types/field": () => "/admin/types/field?type=posts",
  "/admin/backups/restored": () =>
    `/admin/backups/restored?${new URLSearchParams({ name: ids.backup as string, undo: "" })}`,
};

/** Each form filled in, so what comes back is about who sent it and not about what's missing. */
const forms: Record<string, { to?: string; fields?: Fields }> = {};
function fillForms(): void {
  const contact = { plugin: "contact", id: "form" };
  const ownField = (what: string) => `/admin/types/${what}?type=posts&name=${ids.field}`;
  const oneRule = { type: "posts", must_op_title: "shorter", must_v_title: "60" };
  Object.assign(forms, {
    "/admin/account/name": { fields: { publicName: "Riley" } },
    "/admin/api/run": {
      fields: { operation: "create_posts", body: '{"fields":{"title":"New"}}' },
    },
    "/admin/addresses": { fields: { posts: "stories" } },
    "/admin/autosave/:type": { fields: { title: "New", slug: "new" } },
    "/admin/save/:type": { fields: { title: "New", slug: "new" } },
    "/admin/backups/restore": { fields: { confirm: "yes", name: ids.backup } },
    "/admin/bulk/:type": { fields: { confirm: "yes", action: "trash", ids: ids.post } },
    "/admin/cdn": { fields: { zone: "1".repeat(32), token: "y".repeat(40) } },
    "/admin/claude": { fields: { role: "editor" } },
    "/admin/claude/pause": { fields: { paused: "yes" } },
    "/admin/comments/settings": { fields: { type: "posts", approve: "every" } },
    "/admin/discard/:id": { to: `/admin/discard/${ids.post}` },
    "/admin/publish/:id": { to: `/admin/publish/${ids.draft}`, fields: { anyway: "1" } },
    "/admin/schedule/:id": {
      to: `/admin/schedule/${ids.draft}`,
      fields: { publish_at: "2099-01-01T09:00" },
    },
    "/admin/unschedule/:id": { to: `/admin/unschedule/${ids.scheduled}` },
    "/admin/unpublish/:id": { to: `/admin/unpublish/${ids.post}` },
    "/admin/audience/:id/members": { to: `/admin/audience/${ids.draft}/members` },
    "/admin/audience/:id/team": { to: `/admin/audience/${ids.draft}/team` },
    "/admin/audience/:id/everyone": { to: `/admin/audience/${ids.members}/everyone` },
    "/admin/restore/:id/:version": { to: `/admin/restore/${ids.post}/${ids.version}` },
    "/admin/trash/:id": { to: `/admin/trash/${ids.post}` },
    "/admin/quick/:id": {
      to: `/admin/quick/${ids.draft}`,
      fields: {
        title: "Quicker",
        _version: ids.draftVersion as string,
      },
    },
    "/admin/trash": { fields: { forever: ids.trashed as string, confirm: "yes" } },
    "/admin/email": {
      fields: {
        provider: "other",
        host: "smtp.example.com",
        port: "465",
        username: "site",
        password: "not-real",
        from: "site@example.com",
        to: "site@example.com",
        topic: "access",
      },
    },
    "/admin/teams/delete": { to: `/admin/teams/delete?name=${ids.team?.slice("team:".length)}` },
    "/admin/people/:kind/erase": {
      to: "/admin/people/shop:customers/erase",
      fields: { id: ids.customer as string },
    },
    "/admin/groups/save": { fields: { label: "Friends" } },
    "/admin/groups/delete": { to: "/admin/groups/delete?name=old" },
    "/admin/groups/:what{join|leave}": {
      to: "/admin/groups/join?name=vip",
      fields: { email: "new@example.com" },
    },
    "/admin/teams/save": { fields: { label: "Cooks", role: "writer" } },
    "/admin/keys": { fields: { name: "Form", role: "writer", days: "30" } },
    "/admin/keys/preview": { fields: { role: "writer" } },
    "/admin/media/:id": { fields: { alt: "Rows of plants" } },
    "/admin/media/:id/delete": { fields: { everywhere: "1" } },
    "/admin/media/:id/replace": { fields: { to: ids.other as string } },
    "/admin/media/upload": { fields: { files: new File([picture("winter-hills")], "new.webp") } },
    "/admin/media/bulk": {
      fields: { action: "move", to: "Garden", ids: ids.media as string },
    },
    "/admin/media/tag": { fields: { from: "Garden", to: "Yard" } },
    "/admin/media/folder": { fields: { from: "Old", to: "New" } },
    "/admin/members/add": { fields: { email: "new@example.com" } },
    "/admin/members/settings": { fields: { join: "added", wait: "7" } },
    "/admin/staff/:id/erase": {
      to: `/admin/staff/${ids.former}/erase`,
      fields: { confirm: "yes", choice: "agreed" },
    },
    "/admin/staff/invite": { fields: { name: "New", role: "writer" } },
    "/admin/staff/preview": { fields: { role: "writer" } },
    "/admin/places": { fields: { ...contact, go: "move", area: "" } },
    "/admin/places/:plugin/:id": {
      to: "/admin/places/digest/latest",
      fields: { opt_heading: "Last week" },
    },
    "/admin/plugins/:name": { fields: { action: "off" } },
    "/admin/plugins/:name/problems": { to: "/admin/plugins/digest/problems" },
    "/admin/plugins/:name/services/:service": {
      to: "/admin/plugins/digest/services/sender",
      fields: { key: "a-key" },
    },
    "/admin/plugins/:name/use": { fields: { version: ids.plugin as string } },
    "/admin/plugins/npm/add": { fields: { package: npmPlugin, version: "1.2.0" } },
    "/admin/theme/npm/use": { fields: { package: npmTheme, version: "1.0.0" } },
    "/admin/theme/npm/remove": { fields: { package: npmTheme } },
    "/admin/theme/settings/:theme/erase": { to: "/admin/theme/settings/harbor/erase" },
    "/admin/privacy/notice": { fields: { who: "The garden", contact: "garden@example.com" } },
    "/admin/review": {},
    "/admin/roles/confirm": { fields: { ask: "publish posts" } },
    "/admin/roles/delete": { to: `/admin/roles/delete?id=${ids.role}` },
    "/admin/roles/save": { fields: { name: "Cook", from: "writer" } },
    "/admin/roles/permission": {
      fields: { role: ids.role as string, table: "posts", can: "write", whose: "own" },
    },
    "/admin/roles/permission/preview": { fields: { table: "posts", can: "write", whose: "own" } },
    "/admin/roles/type/:type": { fields: { like: "menus" } },
    "/admin/types/field": {
      to: "/admin/types/field?type=posts",
      fields: { label: "Subtitle", kind: "text" },
    },
    "/admin/types/new": { fields: { name: "Recipe" } },
    "/admin/types/remove-type": { to: "/admin/types/remove-type?type=case_studies" },
    "/admin/types/move": { to: ownField("move"), fields: { way: "down" } },
    "/admin/types/remove": { to: ownField("remove") },
    "/admin/types/back": { to: ownField("back") },
    "/admin/rules": { fields: { "ready:posts:pictures": "warn" } },
    "/admin/rules/one": { fields: oneRule },
    "/admin/rules/one/preview": { fields: oneRule },
    "/admin/rules/remove": { to: `/admin/rules/remove?id=${ids.rule}` },
    "/admin/updates/check": { fields: { on: "1" } },
    "/admin/views/:type": { fields: { name: "Mine", query: "q=garlic" } },
    "/admin/views/remove/:type": { fields: { id: ids.view as string } },
    "/admin/roles/permission/remove": {
      to: `/admin/roles/permission/remove?${new URLSearchParams({ role: ids.partRole as string, n: "0", was: ids.mark as string })}`,
    },
    "/admin/webhooks": {
      fields: { name: "Hook", url: "https://example.com/new", events: "content.published" },
    },
    "/admin/webhooks/:id": {
      to: `/admin/webhooks/${ids.webhook}`,
      fields: { name: "Hook", url: "https://example.com/new", events: "content.published" },
    },
    "/admin/webhooks/:id/:action": { to: `/admin/webhooks/${ids.webhook}/pause` },
    "/admin/welcome": { fields: { title: "Fieldnotes", timezone: "UTC" } },
  });
}

/** What the answer means to someone who isn't a programmer. */
function words(status: number): string {
  if (status < 400) return "yes";
  if (status === 401) return "sign in";
  if (status === 403) return "no";
  if (status === 404) return "not there";
  return status < 500 ? "asks" : `broken (${status})`;
}

/** How many rows this site's database has changed so far, apart from notes of someone being refused. */
const changes = (): number => {
  const { db } = now.site.broker as unknown as {
    db: { prepare(sql: string): { get(): { n: number } } };
  };
  return db
    .prepare(
      "SELECT total_changes() - 2 * (SELECT count(*) FROM audit_log WHERE action LIKE '%refused' OR action LIKE '%denied') AS n",
    )
    .get().n;
};

async function ask(who: Role | "visitor", route: Route): Promise<string> {
  const { site } = now;
  const headers: Record<string, string> = { cookie: cookies[who], host: "localhost" };
  if (route.method === "GET") {
    const { status } = await site.app.request(pages[route.path]?.() ?? address(route), { headers });
    return status >= 300 && status < 400 ? "sent on" : words(status);
  }
  const home = await (await site.app.request("/admin/account", { headers })).text();
  const token = /name="_csrf" value="([^"]+)"/.exec(home)?.[1] ?? "";
  const { to = address(route), fields = {} } = forms[route.path] ?? {};
  const body = new FormData();
  body.append("_csrf", token);
  for (const [name, value] of Object.entries(fields))
    for (const one of [value].flat()) body.append(name, one);
  const before = changes();
  const res = await site.app.request(to, {
    method: route.method,
    headers: {
      ...headers,
      origin: "http://localhost",
    },
    body,
  });
  if (res.status >= 400) return words(res.status);
  if (changes() === before) return "nothing";
  // After a change, the next one starts from the same site again.
  now.close();
  now = keepsCustomers(await testSite({ from: base.dir }));
  return "yes";
}

const routesOf = (): Route[] => {
  const seen = new Set<string>();
  return (now.site.app.routes as Route[])
    .filter(({ method, path }) => method !== "ALL" && path.startsWith("/admin"))
    .filter(({ method, path }) => !seen.has(`${method} ${path}`) && seen.add(`${method} ${path}`))
    .sort((a, b) => (`${a.path} ${a.method}` < `${b.path} ${b.method}` ? -1 : 1));
};

it("lets each role into what it should, and nowhere else", async () => {
  const rows: string[] = [];
  for (const route of routesOf()) {
    const answers: string[] = [];
    for (const who of [...roles, "visitor"] as const) answers.push(await ask(who, route));
    rows.push(`| ${route.method} ${route.path.replaceAll("|", "\\|")} | ${answers.join(" | ")} |`);
  }
  const table = `# Who may do what in the admin

Made by \`who-may-what.test.ts\`, which opens every page and sends every form as each role.

- **yes**: the page opened, or the form changed something
- **nothing**: let in, and nothing changed, such as a preview
- **asks**: let in, and something it needs is missing or wrong
- **sent on**: to another page, which decides for itself
- **not there**: it doesn't exist, or this role isn't told that it does
- **no**: refused

| Page or form | ${roles.map((r) => r[0]?.toUpperCase() + r.slice(1)).join(" | ")} | Not signed in |
|---|${"---|".repeat(roles.length + 1)}
${rows.join("\n")}
`;
  await expect(table).toMatchFileSnapshot("./who-may-what.md");
  expect(rows.filter((row) => row.includes("broken"))).toEqual([]);
}, 240_000);

it("refuses every form that didn't come from the admin's own pages", async () => {
  const signIn = [
    "/admin/passkey/signin",
    "/admin/passkey/signin/options",
    "/admin/invite/:token",
    "/admin/sign-in/email",
    "/admin/sign-in/code",
    "/admin/sign-in/link",
  ];
  const home = await now.site.app.request("/admin/account", { headers: { cookie: cookies.owner } });
  const token = /name="_csrf" value="([^"]+)"/.exec(await home.text())?.[1] as string;
  const send = async (route: Route, origin: string, _csrf?: string) => {
    const { to = address(route), fields = {} } = forms[route.path] ?? {};
    const body = new FormData();
    if (_csrf) body.append("_csrf", _csrf);
    for (const [name, value] of Object.entries(fields))
      for (const one of [value].flat()) body.append(name, one);
    const headers = { cookie: cookies.owner, host: "localhost", origin };
    return (await now.site.app.request(to, { method: "POST", headers, body })).status;
  };
  const letIn: string[] = [];
  for (const route of routesOf().filter((r) => r.method === "POST" && !signIn.includes(r.path))) {
    if ((await send(route, "http://localhost")) !== 403)
      letIn.push(`${route.path} without a check`);
    if ((await send(route, "https://elsewhere.example", token)) !== 403)
      letIn.push(`${route.path} from another site`);
  }
  expect(letIn).toEqual([]);
});
