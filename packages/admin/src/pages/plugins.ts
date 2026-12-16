import { isContentFlurryError, keepCallDays, typeNames as plural } from "@contentflurry/core";
import type { PluginHost } from "@contentflurry/plugins";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime, when } from "../dates.ts";
import type { NpmOffer, PluginShelf } from "../options.ts";
import { andList } from "../role-words.ts";
import { formData } from "../session.ts";
import { npmLink, sentOptions, whoMadeIt } from "../site-words.ts";
import type { Admin } from "../tools.ts";

const shown = (c: Context) => [formData(c).permission ?? []].flat().map(String);
const permissionFields = (list: readonly string[]) =>
  list.map((x) => html`<input type="hidden" name="permission" value="${x}" />`);

/** Plugins: adding, approving, setting up, updating and removing them. */
export function pluginRoutes(app: Hono, admin: Admin): void {
  const {
    broker,
    who,
    hidden,
    me,
    fail,
    page,
    options,
    pluginLabel,
    missingServices,
    whereItShows,
    hasServices,
    settingsPicker,
  } = admin;

  // Plugins: the owner sees each permission in plain words and approves exactly that list.
  const versionList = (
    c: Context,
    name: string,
    list: ReturnType<typeof broker.pluginVersions>,
    canGoBack: boolean,
  ) =>
    list.length || canGoBack
      ? html`<details class="plugin-versions"${list.some((v) => v.status === "proposed") ? html` open` : ""}>
          <summary>Versions (${list.length})</summary>
          <ul class="plain">${list.map(
            (v) => html`<li>
              <strong>${v.note}</strong> ${v.status === "active" ? html`<span class="badge">In use</span>` : v.status === "proposed" ? html`<span class="badge">New</span>` : ""}
              <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
              <a href="/admin/plugins/versions/${v.id}">See the code</a>
              ${v.status === "active" ? "" : html`<form method="post" action="/admin/plugins/${name}/use" class="inline">${hidden(c)}<button name="version" value="${v.id}">Use this version</button></form>`}
            </li>`,
          )}</ul>
          ${canGoBack ? html`<form method="post" action="/admin/plugins/${name}/use" class="inline">${hidden(c)}<button name="version" value="original">Go back to the original</button></form>` : ""}
        </details>`
      : "";

  app.get("/admin/plugins/versions/:id", (c) => {
    let version: ReturnType<typeof broker.pluginVersion>;
    try {
      version = broker.pluginVersion(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return page(
      c,
      `Plugin ${version.name}`,
      html`<h1>${version.name}: ${version.note}</h1>
        <p class="muted">${who(version.createdBy)} · ${when(version.createdAt)} · <a href="/admin/plugins">Back to Plugins</a></p>
        ${Object.entries(version.files).map(([path, text]) => html`<section class="card"><h2><code>${path}</code></h2><pre tabindex="0"><code>${text}</code></pre></section>`)}`,
    );
  });

  app.post("/admin/plugins/:name/use", async (c) => {
    const choice = String(formData(c).version ?? "");
    try {
      await broker.usePluginVersion(
        me(),
        c.req.param("name"),
        choice === "original" ? null : choice,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/plugins");
  });

  /** Where a plugin that shows on one page can be seen, or what's missing. */
  const pluginPlace = (name: string) => {
    const where = options.pluginShelf?.entry(name)?.page;
    if (!where) return "";
    const found = where.slugs.map((slug) => broker.bySlug(me(), "page", slug)).find(Boolean);
    const route = broker.types.page?.route;
    if (found?.slug && route) {
      const path = route.replace(":slug", found.slug);
      return html`<p>It shows on <a href="${path}" target="_blank" rel="noopener">${path}</a>.</p>`;
    }
    return html`<p class="warning"><strong>It needs a page to show on.</strong> Publish a page with the address <code>${where.slugs[0]}</code>, and the form appears on it. <a href="/admin/new/page">New page</a></p>`;
  };

  app.get("/admin/plugins", async (c) => {
    const shelf = options.pluginShelf;
    const list = options.plugins?.list() ?? [];
    const errors = options.pluginErrors?.() ?? [];
    let versions: ReturnType<typeof broker.pluginVersions>;
    let offers: Awaited<ReturnType<PluginShelf["offers"]>>;
    try {
      versions = broker.pluginVersions(me());
      offers = (await shelf?.offers(me())) ?? [];
    } catch (err) {
      return fail(c, err);
    }
    const installed = new Set(list.map((p) => p.plugin.info.name));
    // A built-in plugin that was removed is offered again below instead.
    const newPlugins = [...new Set(versions.map((v) => v.name))].filter(
      (n) =>
        !installed.has(n) &&
        (!shelf?.entry(n) || versions.some((v) => v.name === n && v.status === "proposed")),
    );
    const name = c.req.query("plugin") ?? "";
    const label = pluginLabel(name);
    const done = c.req.query("done");
    const said =
      done === "added" && installed.has(name)
        ? {
            title: `${label} is on`,
            text: missingServices(name).length
              ? `It still needs ${missingServices(name)[0]}. Choose Add it below.`
              : pluginPlace(name) ||
                whereItShows(name) ||
                "It works in the background. There's nothing new to see on your pages.",
          }
        : done === "updated" && installed.has(name)
          ? {
              title: `${label} is updated`,
              text: "Your site uses the new version now. If something looks wrong, choose Go back below.",
            }
          : done === "checked" && installed.has(name)
            ? shelf?.update(me(), name)
              ? { title: `There's a new version of ${label}`, text: "See the update below." }
              : { title: `${label} is up to date`, text: "npm has no newer version." }
            : done === "removed" && !installed.has(name)
              ? {
                  title: `${label} is removed`,
                  text: "It's off your site. What it collected is kept, and is still listed under Plugins.",
                }
              : null;
    return page(
      c,
      "Plugins",
      html`<h1>Plugins</h1>
        <p class="muted">Plugins run in a sandbox: they can only do what you approve here, and one that keeps failing is turned off on its own.</p>
        ${said ? html`<section class="card theme-updated" role="status"><h2>${said.title}</h2>${typeof said.text === "string" ? html`<p>${said.text}</p>` : said.text}</section>` : ""}
        ${errors.map((e) => html`<section class="card error"><p>${e}</p></section>`)}
        ${newPlugins.map((n) => {
          const mine = versions.filter((v) => v.name === n);
          const fresh = mine.some((v) => v.status === "proposed");
          return html`<section class="card">
            <h2>${n} <span class="badge">${fresh ? "New from Claude" : "Removed"}</span></h2>
            <p class="muted">${fresh ? "Claude wrote this plugin. Use a version to install it; it then asks for your approval before it runs." : "This plugin is off your site. Use a version to add it again."}</p>
            ${versionList(c, n, mine, false)}
          </section>`;
        })}
        ${list.length || errors.length || newPlugins.length || offers.length ? "" : html`<section class="card"><p>No plugins yet. Add a plugin folder to <code>plugins</code> in contentflurry.config.ts, or ask Claude to write one.</p></section>`}
        ${list.map(({ plugin, state, unapproved, asks }) => {
          const { name, version, description, permissions } = plugin.info;
          const label = pluginLabel(name);
          const mine = versions.filter((v) => v.name === name);
          const live = mine.find((v) => v.status === "active");
          const ready = shelf?.update(me(), name);
          const folder = options.pluginHasFolder?.(name) ?? false;
          const source = shelf?.npmSource(name);
          const stuck = broker.pluginProblems(me()).find((x) => x.plugin === name);
          const nextRuns = broker.pluginNextRuns(me(), name);
          const status =
            state.status === "disabled"
              ? "Off"
              : state.status === "pending" || unapproved.length
                ? "Waiting for your approval"
                : "On";
          return html`<section class="card" id="plugin-${name}">
            <h2>${label} <span class="muted">${version}</span> <span class="badge">${status}</span></h2>
            <p>${description}</p>
            ${source ? html`<p class="muted">From npm: ${npmLink(source.package)}</p>` : ""}
            ${status === "On" && !(done === "added" && c.req.query("plugin") === name) ? html`${pluginPlace(name)}${whereItShows(name)}` : ""}
            ${
              ready
                ? html`<div class="plugin-ready"><div class="grow"><strong>${ready.to ? `Version ${ready.to}` : "A new version"} is ready.</strong> ${ready.releases[0]?.changes[0] ?? ""}</div><a class="button primary" href="/admin/plugins/update/${name}">See the update</a></div>`
                : ""
            }
            <p><strong>It asks to:</strong></p>
            <ul>${asks.length ? asks.map((a, i) => html`<li>${a}${unapproved.includes(permissions[i] ?? "") && state.status !== "pending" ? html` <em>(new)</em>` : ""}</li>`) : html`<li>Nothing beyond its own data</li>`}</ul>
            ${status === "On" && missingServices(name).length ? html`<div class="plugin-ready"><div class="grow"><strong>It needs ${missingServices(name)[0]}.</strong> Until you add it, part of it doesn't work.</div><a class="button primary" href="/admin/plugins/${name}/settings#services">Add it</a></div>` : ""}
            ${state.lastError ? html`<p class="muted">Last problem: ${state.lastError}</p>` : ""}
            ${nextRuns.length ? html`<p class="muted">Runs next: ${nextRuns.map((r) => localTime(r.at)).join(", ")}</p>` : ""}
            ${
              stuck
                ? html`<div class="plugin-ready"><div class="grow"><strong>It couldn't finish ${stuck.count === 1 ? "something" : `${stuck.count} things`}.</strong> ${stuck.problem}</div>
                  <form method="post" action="/admin/plugins/${name}/problems" class="inline actions">${hidden(c)}${status === "On" ? html`<button name="action" value="again" aria-label="Try again for ${label}">Try again</button>` : ""}<button name="action" value="dismiss" class="quiet" aria-label="Dismiss ${label}'s problem">Dismiss</button></form></div>`
                : ""
            }
            ${live && live.createdBy !== me().id && live.createdBy.startsWith("agent:") ? html`<p class="muted">Running a version Claude wrote.</p>` : ""}
            ${versionList(c, name, mine, Boolean(plugin.version) && folder)}
            <div class="actions">
              <form method="post" action="/admin/plugins/${name}" class="inline">
                ${hidden(c)}
                ${
                  state.status === "active" && !unapproved.length
                    ? html`<button name="action" value="off" aria-label="Turn off ${label}">Turn off</button>`
                    : html`<button class="primary" name="action" value="approve" aria-label="Approve and turn on ${label}">Approve and turn on</button>`
                }
              </form>
              ${hasSettings(name) || hasServices(name) ? html`<a class="button" href="/admin/plugins/${name}/settings" aria-label="${label} settings">Settings</a>` : ""}
              ${live?.replaces ? html`<form method="post" action="/admin/plugins/${name}/use" class="inline" data-confirm="Go back to ${label} as it was before the update? You can update again at any time." data-confirm-action="Go back">${hidden(c)}<button name="version" value="${live.replaces}" aria-label="Go back to ${label} before the update">Go back</button></form>` : ""}
              ${source && shelf?.offersNpm && !ready ? html`<form method="post" action="/admin/plugins/npm/check" class="inline" data-busy="Asking npm…">${hidden(c)}<button name="plugin" value="${name}" aria-label="Check for a new version of ${label}">Check for a new version</button></form>` : ""}
              ${folder || !shelf ? "" : html`<form method="post" action="/admin/plugins/${name}/remove" class="inline" data-confirm="Remove ${label} from your site? What it collected is kept, and you can add it again at any time." data-confirm-action="Remove">${hidden(c)}<button class="quiet" aria-label="Remove ${label}">Remove</button></form>`}
            </div>
          </section>`;
        })}
        ${
          offers.length
            ? html`<h2 class="section-head">Add a plugin</h2>
              <p class="muted">These come with ContentFlurry. Need something else? Ask Claude to write it.</p>
              <ul class="theme-gallery">${offers.map(
                (o) =>
                  html`<li class="card plugin-offer"><h3>${o.label}</h3><p class="muted">${o.blurb}</p><div class="actions"><a class="button" href="/admin/plugins/add/${o.id}" aria-label="Add ${o.label}">Add</a></div></li>`,
              )}</ul>`
            : ""
        }
        ${
          shelf?.offersNpm
            ? html`<section class="card"><h2>Add a plugin from npm</h2>
              <p>Anyone can publish a plugin on npm, a public library of code. <a href="https://www.npmjs.com/search?q=keywords:contentflurry-plugin" target="_blank" rel="noopener noreferrer">Browse ContentFlurry plugins on npm</a>, then copy the name of the one you want.</p>
              ${npmForm(c)}</section>`
            : ""
        }`,
    );
  });
  const npmForm = (c: Context, typed = "") =>
    html`<form method="post" action="/admin/plugins/npm/look" data-busy="Asking npm…">${hidden(c)}
      <label for="npm-package">Name on npm</label>
      <div class="copy-row"><input id="npm-package" name="package" value="${typed}" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="contentflurry-plugin-guestbook" /><button class="primary">Look it up</button></div>
      <p class="muted">You see what it does and may do before anything is added. npm sees your server's address, and nothing about you or your visitors.</p></form>`;

  // A plugin from npm: look it up, see what it does, then add exactly that version (D-105).
  app.post("/admin/plugins/npm/look", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const typed = String(formData(c).package ?? "");
    try {
      const name = await shelf.look(me(), typed);
      return c.redirect(`/admin/plugins/npm/look?package=${encodeURIComponent(name)}`, 303);
    } catch (err) {
      if (!isContentFlurryError(err) || !err.code.startsWith("CF-PLG")) return fail(c, err);
      return page(
        c,
        "Add a plugin from npm",
        html`<p><a href="/admin/plugins">← Plugins</a></p><h1>Add a plugin from npm</h1>
          <section class="card error" role="alert"><h2>${err.message}</h2><p>${err.fix}</p><p class="muted">Code ${err.code}</p></section>
          <section class="card">${npmForm(c, typed)}</section>`,
        400,
      );
    }
  });

  app.get("/admin/plugins/npm/look", async (c) => {
    let offer: NpmOffer | null;
    try {
      offer = (await options.pluginShelf?.npmOffer(me(), c.req.query("package") ?? "")) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/plugins");
    const keeps = offer.types.map((t) => t.replaceAll("_", " "));
    return page(
      c,
      `Add ${offer.name}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Add ${offer.name}</h1><p class="lede">${offer.description}</p></div></div>
        ${offer.problem ? html`<section class="card error" role="alert"><h2>It can't be added to your site</h2><p>It can't be added because ${offer.problem}. Nothing on your site changed.</p></section>` : ""}
        ${whoMadeIt(offer, "plugin")}
        <section class="card"><h2>What it may do</h2>
          <ul>${offer.asks.map((a) => html`<li>${a}</li>`)}
            ${keeps.length ? html`<li>Keep its own list of ${andList(keeps)} on your site. You find it under Plugins. Claude can't see it unless you allow that.</li>` : ""}
            <li>Show things on your pages, where your theme has a place for them, and receive forms that visitors send</li></ul>
          <p class="muted">It can't do anything else. It runs in a sandbox, with no access to your files, passwords or other sites.</p>
          ${
            offer.problem
              ? html`<div class="actions"><a class="button" href="/admin/plugins">Back to Plugins</a></div>`
              : html`<form method="post" action="/admin/plugins/npm/add">${hidden(c)}${permissionFields(offer.permissions)}<input type="hidden" name="package" value="${offer.package}" /><input type="hidden" name="version" value="${offer.version}" />
            <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>`
          }
        </section>`,
    );
  });

  app.post("/admin/plugins/npm/add", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const body = formData(c);
    try {
      const name = await shelf.addFromNpm(
        me(),
        String(body.package ?? ""),
        String(body.version ?? ""),
        shown(c),
      );
      return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/plugins/npm/check", async (c) => {
    const shelf = options.pluginShelf;
    if (!shelf?.offersNpm) return c.notFound();
    const name = String(formData(c).plugin ?? "");
    try {
      await shelf.checkNpm(me(), name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=checked&plugin=${encodeURIComponent(name)}`, 303);
  });

  // What a plugin does and may do, before anything happens.
  app.get("/admin/plugins/add/:name", async (c) => {
    let offer: Awaited<ReturnType<PluginShelf["offers"]>>[number] | undefined;
    try {
      offer = (await options.pluginShelf?.offers(me()))?.find((o) => o.id === c.req.param("name"));
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/plugins");
    const keeps = offer.types.map((t) => plural(t).toLowerCase());
    return page(
      c,
      `Add ${offer.label}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Add ${offer.label}</h1><p class="lede">${offer.blurb}</p></div></div>
        <section class="card"><h2>What it may do</h2>
          <ul>${offer.asks.map((a) => html`<li>${a}</li>`)}
            ${keeps.length ? html`<li>Keep its own list of ${andList(keeps)} on your site. You find it under Plugins. Claude can't see it unless you allow that.</li>` : ""}</ul>
          <p class="muted">It can't do anything else. It runs in a sandbox, with no access to your files, passwords or other sites.</p>
          ${broker.mailSettings(me()) || !offer.permissions.includes("email:send") || !options.sendMail ? "" : html`<p class="warning">Your site can't send email yet, so you'll find new messages under Plugins only. <a href="/admin/email">Set up email</a></p>`}
          ${pluginPlace(offer.id)}
          <form method="post" action="/admin/plugins/add/${offer.id}">${hidden(c)}${permissionFields(offer.permissions)}
            <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>
        </section>`,
    );
  });

  app.post("/admin/plugins/add/:name", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    try {
      await options.pluginShelf.add(me(), name, shown(c));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
  });

  app.get("/admin/plugins/update/:name", async (c) => {
    const name = c.req.param("name");
    const shelf = options.pluginShelf;
    let u: ReturnType<PluginShelf["update"]>;
    let asks: { permission: string; asks: string }[];
    try {
      u = shelf?.update(me(), name) ?? null;
      if (!shelf || !u) return c.redirect("/admin/plugins");
      asks = await shelf.newPermissions(me(), name, u.clash);
    } catch (err) {
      return fail(c, err);
    }
    const form = (text: string, kind: string, plain: boolean, ask = "") =>
      html`<form method="post" action="/admin/plugins/update/${name}" class="inline" ${ask ? html`data-confirm="${ask}" data-confirm-action="${text}"` : ""}>${hidden(c)}${permissionFields(asks.map((a) => a.permission))}<input type="hidden" name="version" value="${u.to ?? ""}" />${plain ? html`<input type="hidden" name="plain" value="1" />` : ""}<button class="${kind}">${text}</button></form>`;
    const without = form(
      "Update without Claude's changes",
      "",
      true,
      "Use the new version without Claude's changes? The plugin as it is now is kept, so you can go back.",
    );
    return page(
      c,
      `Update ${u.label}`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>Update ${u.label}</h1>
          <p class="lede">${u.to ? `${u.from ? `From version ${u.from} to ${u.to}` : `The new version is ${u.to}`}. ` : ""}What it collected stays, and you can go back at any time.</p></div></div>
        <section class="card"><h2>What's new</h2>
          ${
            u.releases.length
              ? u.releases.map(
                  (r) =>
                    html`${u.releases.length > 1 ? html`<h3>${r.version}</h3>` : ""}<ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                )
              : html`<p>The plugin doesn't say what changed.</p>`
          }
        </section>
        <section class="card ${asks.length ? "must-choose" : ""}"><h2>What it may do</h2>
          ${asks.length ? html`<p>The new version also asks to:</p><ul>${asks.map((a) => html`<li><strong>${a.asks}</strong></li>`)}</ul><p class="muted">Updating allows this too.</p>` : html`<p>The same as now. It asks for nothing new.</p>`}
        </section>
        ${
          u.clash
            ? html`<section class="card must-choose"><h2>Claude's changes don't fit the new version</h2><p>Claude changed this plugin for you, in the same places as the new version. You can update without those changes, then ask Claude to make them again. The plugin as it is now is kept, so you can go back to it.</p></section>`
            : u.changed
              ? html`<section class="card"><h2>Claude's changes come along</h2><p>Claude changed this plugin for you. Those changes and what's new are in different places, so you keep both.</p></section>`
              : ""
        }
        <div class="actions">${u.clash ? without : html`${form(asks.length ? "Allow and update" : "Update", "primary", false)}${u.changed ? without : ""}`}<a class="button" href="/admin/plugins">Not now</a></div>`,
    );
  });

  app.post("/admin/plugins/update/:name", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    const body = formData(c);
    const version = typeof body.version === "string" ? body.version : undefined;
    try {
      await options.pluginShelf.applyUpdate(me(), name, body.plain === "1", shown(c), version);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=updated&plugin=${encodeURIComponent(name)}`, 303);
  });

  app.post("/admin/plugins/:name/remove", async (c) => {
    const name = c.req.param("name");
    if (!options.pluginShelf) return c.notFound();
    try {
      await options.pluginShelf.remove(me(), name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=removed&plugin=${encodeURIComponent(name)}`, 303);
  });

  /** Where a plugin sends things: what's still needed, the owner's keys, and its latest requests (D-117). */
  const servicesCards = (c: Context, name: string, problem?: { service: string; text: string }) => {
    const host = options.plugins;
    if (!host || !hasServices(name)) return "";
    if (!host.reachesOut)
      return html`<section class="card" id="services"><h2>Outside services</h2><p>This plugin contacts outside services, which is turned off on this site.</p></section>`;
    const calls = broker.pluginCalls(me(), name);
    return html`<section class="card" id="services"><h2>Outside services</h2>
      <p class="muted">The plugin can contact these and nothing else. It never sees your keys: ContentFlurry adds them, and only for the address they belong to.</p>
      ${host.services(me(), name).map((s) => {
        const wrong = problem?.service === s.service ? problem.text : "";
        const id = `service-${s.service}`;
        return html`<form method="post" action="/admin/plugins/${name}/services/${s.service}" class="service" autocomplete="off">${hidden(c)}
          <h3>${s.asksHost ? s.service : s.host} <span class="badge">${s.ready ? "Ready" : s.host ? "Needs a key" : "Needs an address"}</span></h3>
          <p class="muted">The plugin says this is to: “${s.why}”</p>
          ${wrong ? html`<p class="warning" role="alert">${wrong}</p>` : ""}
          ${s.asksHost ? html`<label for="${id}-host">Address</label>${s.help ? html`<p class="muted" id="${id}-help">${s.help}</p>` : ""}<input id="${id}-host" name="host" value="${s.host ?? ""}" placeholder="api.example.com" required spellcheck="false" autocapitalize="none" ${s.help ? html`aria-describedby="${id}-help"` : ""} />` : ""}
          ${s.key ? html`<label for="${id}-key">${s.key.label}</label>${s.key.url ? html`<p class="muted">Find it at <a href="${s.key.url}" target="_blank" rel="noopener noreferrer">${s.key.url}</a></p>` : ""}<input id="${id}-key" type="password" name="key" autocomplete="off" spellcheck="false" placeholder="${s.key.saved ? "Saved. Type a new one to replace it" : ""}" ${s.key.saved ? "" : "required"} />` : ""}
          ${s.asksHost || s.key ? html`<div class="actions"><button class="${s.ready ? "" : "primary"}" aria-label="Save ${s.asksHost ? s.service : s.host}">Save</button></div>` : ""}
        </form>`;
      })}</section>
      <section class="card"><h2>Latest requests</h2>
      <p class="muted">Kept for ${keepCallDays} days. What was sent isn't kept, since it could be about someone.</p>
      ${
        calls.length
          ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Address</th><th>Result</th></tr></thead><tbody>${calls.map(
              (x) =>
                html`<tr><td>${when(x.at)}</td><td>${x.method} ${x.host}</td><td>${x.problem ?? (x.status === null ? "No answer yet" : `${x.status >= 200 && x.status < 300 ? "Worked" : x.status === 401 || x.status === 403 ? "Refused. Check the key" : "Didn't work"} (${x.status})`)}</td></tr>`,
            )}</tbody></table></div>`
          : html`<p>None yet.</p>`
      }</section>`;
  };

  // What the owner can change about a plugin without touching its code (D-103).
  const pluginSettingsPage = (
    c: Context,
    name: string,
    {
      sent,
      problems = [],
      service,
    }: {
      sent?: Record<string, unknown>;
      problems?: string[];
      service?: { service: string; text: string };
    } = {},
  ) => {
    // Asks the broker first: only people who manage plugins see this.
    broker.pluginVersions(me());
    const { plugin } = (options.plugins as PluginHost).status(name);
    const declared = plugin.info.settings;
    const saved = broker.pluginSettings(name);
    const label = pluginLabel(name);
    const done = problems.length || service ? undefined : c.req.query("done");
    const action = `/admin/plugins/${name}/settings`;
    return page(
      c,
      `${label} settings`,
      html`<p><a href="/admin/plugins">← Plugins</a></p>
        <div class="page-head"><div><h1>${label} settings</h1><p class="lede">Changes show on your site as soon as you save.</p></div></div>
        ${done ? html`<section class="card theme-updated" role="status"><h2>${done === "original" ? "Back to the original settings" : done === "service" ? "Saved" : "Settings saved"}</h2>${done === "service" ? html`<p>${missingServices(name).length ? `It still needs ${missingServices(name)[0]}.` : `${label} has what it needs to contact its services.`}</p>` : pluginPlace(name) || html`<p>Your site uses them now.</p>`}</section>` : ""}
        ${problems.length ? html`<section class="card error" role="alert"><h2>Nothing is saved yet</h2><ul>${problems.map((x) => html`<li>${x}</li>`)}</ul></section>` : ""}
        ${
          hasSettings(name)
            ? html`<section class="card"><form method="post" action="${action}">${hidden(c)}
          ${settingsPicker(declared, sent ?? saved)}
          <div class="actions"><button class="primary">Save settings</button><a class="button" href="/admin/plugins">Cancel</a></div></form></section>`
            : ""
        }
        ${servicesCards(c, name, service)}
        ${
          Object.keys(saved).length
            ? html`<form method="post" action="${action}" data-confirm="Put every setting of ${label} back to how it came? What you typed here is lost." data-confirm-action="Use the original settings">${hidden(c)}<input type="hidden" name="reset" value="1" /><button class="quiet">Use the original settings</button></form>`
            : ""
        }`,
      problems.length || service ? 400 : 200,
    );
  };
  const hasSettings = (name: string) =>
    Boolean(options.plugins?.has(name)) &&
    Object.keys(options.plugins?.status(name).plugin.info.settings ?? {}).length > 0;
  app.get("/admin/plugins/:name/settings", (c) => {
    const name = c.req.param("name");
    if (!hasSettings(name) && !hasServices(name)) return c.notFound();
    try {
      return pluginSettingsPage(c, name);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/plugins/:name/settings", (c) => {
    const name = c.req.param("name");
    if (!options.plugins || !hasSettings(name)) return c.notFound();
    const body = formData(c);
    const reset = body.reset === "1";
    try {
      const declared = options.plugins.status(name).plugin.info.settings;
      const sent = reset ? {} : sentOptions(declared, body);
      const problems = options.plugins.saveSettings(me(), name, sent);
      if (problems.length) return pluginSettingsPage(c, name, { sent, problems });
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(
      `/admin/plugins/${name}/settings?done=${reset ? "original" : "settings"}`,
      303,
    );
  });

  app.post("/admin/plugins/:name/services/:service", (c) => {
    const { name, service } = c.req.param();
    if (!options.plugins || !hasServices(name)) return c.notFound();
    const body = formData(c);
    try {
      const [text] = options.plugins.saveService(me(), name, service, {
        host: String(body.host ?? ""),
        key: String(body.key ?? ""),
      });
      if (text) return pluginSettingsPage(c, name, { service: { service, text } });
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins/${name}/settings?done=service`, 303);
  });

  app.post("/admin/plugins/:name/problems", (c) => {
    const again = formData(c).action === "again";
    try {
      broker.settlePluginProblems(me(), c.req.param("name"), again);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(`/admin/plugins?done=${again ? "tryingAgain" : "dismissed"}`, 303);
  });

  app.post("/admin/plugins/:name", (c) => {
    const name = c.req.param("name");
    if (!options.plugins?.has(name)) return c.notFound();
    const status = options.plugins.status(name);
    const action = String(formData(c).action ?? "");
    try {
      if (action === "approve")
        broker.approvePlugin(me(), status.plugin.info.name, status.plugin.info.permissions);
      else if (action === "off") broker.disablePlugin(me(), status.plugin.info.name);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/plugins");
  });
}
