import {
  isContentFlurryError,
  keepCallDays,
  typeNames as plural,
  typeName,
} from "@contentflurry/core";
import { type PluginAsk, type PluginHost, riskOfAll } from "@contentflurry/plugins";
import { type Context, Hono } from "hono";
import { html, raw } from "hono/html";
import { localTime, when } from "../dates.ts";
import type { AdminEnv } from "../env.ts";
import { npmCard, npmLink, npmLookup, updateParts, whoMadeIt } from "../extensions.ts";
import type { OwnList } from "../options.ts";
import { askFirst, askList, riskLevel, riskSummary } from "../plugin-risk.ts";
import { andList } from "../role-words.ts";
import { formData } from "../session.ts";
import { sentOptions } from "../site-words.ts";

const shown = (c: Context<AdminEnv>) => [formData(c).permission ?? []].flat().map(String);
const permissionFields = (list: readonly string[]) =>
  list.map((x) => html`<input type="hidden" name="permission" value="${x}" />`);

/** What a plugin keeps private, and where the owner finds it. */
const keptBy = (lists: readonly OwnList[], named: (type: string) => string): string => {
  const said = (
    [
      ["plugin", "Plugins"],
      ["admin", "Content"],
    ] as const
  ).flatMap(([who, area]) => {
    const mine = lists.filter((l) => l.managedBy === who).map((l) => named(l.type).toLowerCase());
    return mine.length
      ? [` It keeps its own list of ${andList(mine)}, which you find under ${area}.`]
      : [];
  });
  return said.length ? `${said.join("")} Claude can't see that unless you allow it.` : "";
};

/** What a plugin may do, before it's added. */
const mayDo = (asks: readonly PluginAsk[], keeps: string) =>
  html`${riskSummary(asks)}${askList(asks)}
    <p class="muted">Like any plugin, it can also show things where your theme has a place for them, and take in
      forms that visitors send.${keeps} It can't do anything else: it runs in a sandbox, with no access to your files, passwords or other sites.</p>`;

/** A high risk is asked about once more, with what it is. */
const asking = (label: string, asks: readonly PluginAsk[]) => {
  const ask = askFirst(label, asks);
  return ask ? html`data-confirm="${ask}" data-confirm-action="Yes, allow it" data-danger` : "";
};

/** Plugins: adding, approving, setting up, updating and removing them. */
export const pluginPages = new Hono<AdminEnv>();

// Plugins: the owner sees each permission in plain words and approves exactly that list.
const versionList = (
  c: Context<AdminEnv>,
  name: string,
  list: ReturnType<AdminEnv["Variables"]["broker"]["extensions"]["find"]>,
  canGoBack: boolean,
) => {
  const { hidden, who } = c.var;
  return list.length || canGoBack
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
};

pluginPages.get("/versions/:id", (c) => {
  const { broker, who, me, page } = c.var;
  const version = broker.extensions.get(me, "plugin", c.req.param("id"));
  if (!version) return c.notFound();
  return page(c, {
    title: `Plugin ${version.name}`,
    heading: html`${version.name}: ${version.note}`,
    body: html`<p class="muted">${who(version.createdBy)} · ${when(version.createdAt)} · <a href="/admin/plugins">Back to Plugins</a></p>
      ${Object.entries(version.files).map(
        ([path, text]) => html`<section class="card">
        <h2><code>${path}</code></h2><pre tabindex="0"><code>${text}</code></pre></section>`,
      )}`,
  });
});

pluginPages.post("/:name/use", async (c) => {
  const { broker, me } = c.var;
  const choice = String(formData(c).version ?? "");
  await broker.extensions.use(
    me,
    "plugin",
    c.req.param("name"),
    choice === "original" ? null : choice,
  );
  return c.redirect("/admin/plugins");
});

/** Where a plugin that shows on one page can be seen, or what's missing. */
const pluginPlace = (c: Context<AdminEnv>, name: string) => {
  const { broker, me, options } = c.var;
  const where = options.pluginShelf?.entry(name)?.page;
  if (!where) return "";
  const found = where.slugs.map((slug) => broker.bySlug(me, "pages", slug)).find(Boolean);
  const route = broker.types.pages?.route;
  if (found?.slug && route) {
    const path = route.replace(":slug", found.slug);
    return html`<p>It shows on <a href="${path}" target="_blank" rel="noopener">${path}</a>.</p>`;
  }
  return html`<p class="warning"><strong>It needs a page to show on.</strong> Publish a page with the address <code>${where.slugs[0]}</code>, and the form appears on it. <a href="/admin/new/pages">New page</a></p>`;
};

pluginPages.get("/", async (c) => {
  const {
    broker,
    hidden,
    me,
    page,
    options,
    pluginLabel,
    missingServices,
    whereItShows,
    hasServices,
  } = c.var;
  const shelf = options.pluginShelf;
  const list = options.plugins?.find() ?? [];
  const errors = options.pluginErrors?.() ?? [];
  const versions = broker.extensions.find(me, "plugin");
  const offers = (await shelf?.offers(me)) ?? [];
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
            : pluginPlace(c, name) ||
              whereItShows(name) ||
              "It works in the background. There's nothing new to see on your pages.",
        }
      : done === "updated" && installed.has(name)
        ? {
            title: `${label} is updated`,
            text: "Your site uses the new version now. If something looks wrong, choose Go back below.",
          }
        : done === "checked" && installed.has(name)
          ? shelf?.update(me, name)
            ? { title: `There's a new version of ${label}`, text: "See the update below." }
            : { title: `${label} is up to date`, text: "npm has no newer version." }
          : done === "removed" && !installed.has(name)
            ? {
                title: `${label} is removed`,
                text: "It's off your site. What it collected is kept, and is still listed under Plugins.",
              }
            : null;
  return page(c, {
    title: "Plugins",
    body: html`<p class="muted">Plugins run in a sandbox: they can only do what you approve here, and one that keeps failing is turned off on its own.</p>
      ${
        said
          ? html`<section class="card theme-updated" role="status">
        <h2>${said.title}</h2>${typeof said.text === "string" ? html`<p>${said.text}</p>` : said.text}</section>`
          : ""
      }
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
      ${
        list.length || errors.length || newPlugins.length || offers.length
          ? ""
          : html`<section class="card">
        <p>No plugins yet. Add a plugin folder to <code>plugins</code> in contentflurry.config.ts, or ask Claude to write one.</p>
        </section>`
      }
      ${list.map(({ plugin, state, unapproved, asks }) => {
        const { name, version, description, permissions } = plugin.info;
        const label = pluginLabel(name);
        const mine = versions.filter((v) => v.name === name);
        const live = mine.find((v) => v.status === "active");
        const ready = shelf?.update(me, name);
        const folder = options.pluginHasFolder?.(name) ?? false;
        const source = shelf?.npmSource(name);
        const stuck = broker.pluginJobs.problems(me).find((x) => x.plugin === name);
        const nextRuns = broker.pluginJobs.nextRuns(me, name);
        const waits = state.status === "pending" || unapproved.length > 0;
        const status =
          state.status === "disabled" ? "Off" : waits ? "Waiting for your approval" : "On";
        const fresh = state.status === "pending" ? [] : unapproved;
        return html`<section class="card" id="plugin-${name}">
          <h2>${label} <span class="muted">${version}</span> <span class="badge ${status === "On" ? "published" : waits ? "waiting" : ""}">${status}</span></h2>
          <p>${description}</p>
          ${source ? html`<p class="muted">From npm: ${npmLink(source.package)}</p>` : ""}
          ${live && live.createdBy !== me.id && live.createdBy.startsWith("agent:") ? html`<p class="muted">Running a version Claude wrote.</p>` : ""}
          ${
            status === "On" && missingServices(name).length
              ? html`<div class="plugin-ready">
            <div class="grow"><strong>It needs ${missingServices(name)[0]}.</strong> Until you add it, part of it doesn't work.</div>
            <a class="button primary" href="/admin/plugins/${name}/settings#services">Add it</a></div>`
              : ""
          }
          ${
            stuck
              ? html`<div class="plugin-ready">
                <div class="grow"><strong>It couldn't finish ${stuck.count === 1 ? "something" : `${stuck.count} things`}.</strong> ${stuck.problem}</div>
                <form method="post" action="/admin/plugins/${name}/problems" class="inline actions">${hidden(c)}${status === "On" ? html`<button name="action" value="again" aria-label="Try again for ${label}">Try again</button>` : ""}<button name="action" value="dismiss" class="quiet" aria-label="Dismiss ${label}'s problem">Dismiss</button></form>
                  </div>`
              : ""
          }
          ${state.lastError ? html`<p class="muted">Last problem: ${state.lastError}</p>` : ""}
          ${
            ready
              ? html`<div class="plugin-ready">
                <div class="grow"><strong>${ready.to ? `Version ${ready.to}` : "A new version"} is ready.</strong> ${ready.releases[0]?.changes[0] ?? ""}</div>
                <a class="button primary" href="/admin/plugins/update/${name}">See the update</a></div>`
              : ""
          }
          ${status === "On" && !(done === "added" && c.req.query("plugin") === name) ? html`${pluginPlace(c, name)}${whereItShows(name)}` : ""}
          ${waits && state.status !== "disabled" ? html`<p><strong>${fresh.length ? `It's stopped until you allow what's new.` : "It does nothing until you approve it."}</strong></p>${riskSummary(asks)}` : ""}
          ${
            asks.length
              ? html`<details class="plugin-asks" ${waits ? raw("open") : ""}>
                <summary><span>What it may do</span> ${riskLevel(riskOfAll(asks))}</summary>${askList(asks, fresh)}</details>`
              : html`<p class="plugin-asks">It uses nothing but its own data. ${riskLevel("low")}</p>`
          }
          ${status === "On" ? withinRole(c, name, label, permissions, state.role) : ""}
          ${nextRuns.length ? html`<p class="muted">Runs next: ${nextRuns.map((r) => localTime(r.at)).join(", ")}</p>` : ""}
          ${versionList(c, name, mine, Boolean(plugin.version) && folder)}
          <div class="actions">
            <form method="post" action="/admin/plugins/${name}" class="inline" ${status === "On" ? "" : asking(label, asks)}>
              ${hidden(c)}${status === "On" ? "" : permissionFields(permissions)}
              ${
                state.status === "active" && !unapproved.length
                  ? html`<button name="action" value="off" aria-label="Turn off ${label}">Turn off</button>`
                  : html`<button class="primary" name="action" value="approve" aria-label="${waits ? "Approve and turn on" : "Turn on"} ${label}">${waits ? "Approve and turn on" : "Turn on"}</button>`
              }
            </form>
            ${hasSettings(c, name) || hasServices(name) || Object.keys(eventsOf(c, name)).length ? html`<a class="button" href="/admin/plugins/${name}/settings" aria-label="${label} settings">Settings</a>` : ""}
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
                html`<li class="card plugin-offer">
                  <h3>${o.label}</h3>
                  <p class="muted">${o.blurb}</p>
                  <div class="actions"><a class="button" href="/admin/plugins/add/${o.id}" aria-label="Add ${o.label}">Add</a></div>
                  </li>`,
            )}</ul>`
          : ""
      }
      ${shelf?.offersNpm ? npmCard("plugin", hidden(c)) : ""}`,
  });
});
// A plugin from npm: look it up, see what it does, then add exactly that version (D-105).
pluginPages.post(
  "/npm/look",
  npmLookup("plugin", (c) => c.var.options.pluginShelf),
);

pluginPages.get("/npm/look", async (c) => {
  const { hidden, me, page, options } = c.var;
  const offer = (await options.pluginShelf?.npmOffer(me, c.req.query("package") ?? "")) ?? null;
  if (!offer) return c.redirect("/admin/plugins");
  const keeps = keptBy(offer.types, typeName);
  return page(c, {
    title: `Add ${offer.name}`,
    back: ["Plugins", "/admin/plugins"],
    lede: offer.description,
    body: html`${
      offer.problem
        ? html`<section class="card error" role="alert">
      <h2>It can't be added to your site</h2>
      <p>It can't be added because ${offer.problem}. Nothing on your site changed.</p>
      </section>`
        : ""
    }
      ${whoMadeIt("plugin", offer)}
      <section class="card"><h2>What it may do</h2>
        ${mayDo(offer.asks, keeps)}
        ${
          offer.problem
            ? html`<div class="actions"><a class="button" href="/admin/plugins">Back to Plugins</a></div>`
            : html`<form method="post" action="/admin/plugins/npm/add" ${asking(offer.name, offer.asks)}>${hidden(c)}${permissionFields(offer.permissions)}<input type="hidden" name="package" value="${offer.package}" /><input type="hidden" name="version" value="${offer.version}" />
          <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>`
        }
      </section>`,
  });
});

pluginPages.post("/npm/add", async (c) => {
  const { me, options } = c.var;
  const shelf = options.pluginShelf;
  if (!shelf?.offersNpm) return c.notFound();
  const body = formData(c);
  const name = await shelf.addFromNpm(
    me,
    String(body.package ?? ""),
    String(body.version ?? ""),
    shown(c),
  );
  return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
});

pluginPages.post("/npm/check", async (c) => {
  const { me, options } = c.var;
  const shelf = options.pluginShelf;
  if (!shelf?.offersNpm) return c.notFound();
  const name = String(formData(c).plugin ?? "");
  await shelf.checkNpm(me, name);
  return c.redirect(`/admin/plugins?done=checked&plugin=${encodeURIComponent(name)}`, 303);
});

// What a plugin does and may do, before anything happens.
pluginPages.get("/add/:name", async (c) => {
  const { broker, hidden, me, page, options } = c.var;
  const offer = (await options.pluginShelf?.offers(me))?.find((o) => o.id === c.req.param("name"));
  if (!offer) return c.redirect("/admin/plugins");
  const keeps = keptBy(offer.types, plural);
  return page(c, {
    title: `Add ${offer.label}`,
    back: ["Plugins", "/admin/plugins"],
    lede: offer.blurb,
    body: html`<section class="card"><h2>What it may do</h2>
        ${mayDo(offer.asks, keeps)}
        ${broker.mail.get(me) || !offer.permissions.includes("people:email:owner") || !options.sendMail ? "" : html`<p class="warning">Your site can't send email yet, so you'll find new messages under Plugins only. <a href="/admin/email">Set up email</a></p>`}
        ${pluginPlace(c, offer.id)}
        <form method="post" action="/admin/plugins/add/${offer.id}">${hidden(c)}${permissionFields(offer.permissions)}
          <div class="actions"><button class="primary">Add and turn on</button><a class="button" href="/admin/plugins">Cancel</a></div></form>
      </section>`,
  });
});

pluginPages.post("/add/:name", async (c) => {
  const { me, options } = c.var;
  const name = c.req.param("name");
  if (!options.pluginShelf) return c.notFound();
  await options.pluginShelf.add(me, name, shown(c));
  return c.redirect(`/admin/plugins?done=added&plugin=${encodeURIComponent(name)}`, 303);
});

pluginPages.get("/update/:name", async (c) => {
  const { hidden, me, page, options } = c.var;
  const name = c.req.param("name");
  const shelf = options.pluginShelf;
  const u = shelf?.update(me, name) ?? null;
  if (!shelf || !u) return c.redirect("/admin/plugins");
  const asks = await shelf.newPermissions(me, name, u.clashes.length > 0);
  const { versions, news, claudes, button } = updateParts(
    "plugin",
    u,
    `/admin/plugins/update/${name}`,
    html`${hidden(c)}${permissionFields(asks.map((a) => a.permission))}`,
  );
  return page(c, {
    title: `Update ${u.label}`,
    back: ["Plugins", "/admin/plugins"],
    lede: `${versions}What it collected stays, and you can go back at any time.`,
    body: html`${news}
      <section class="card ${asks.length ? "must-choose" : ""}"><h2>What it may do</h2>
        ${asks.length ? html`<p><strong>The new version also asks to:</strong></p>${askList(asks)}<p class="muted">Updating allows this too.</p>` : html`<p>The same as now. It asks for nothing new.</p>`}
      </section>
      ${claudes}
      <div class="actions">${button(asks.length ? "Allow and update" : "Update")}<a class="button" href="/admin/plugins">Not now</a></div>`,
  });
});

pluginPages.post("/update/:name", async (c) => {
  const { me, options } = c.var;
  const name = c.req.param("name");
  if (!options.pluginShelf) return c.notFound();
  const body = formData(c);
  const version = typeof body.version === "string" ? body.version : undefined;
  await options.pluginShelf.applyUpdate(me, name, {
    plain: body.plain === "1",
    version,
    permissions: shown(c),
  });
  return c.redirect(`/admin/plugins?done=updated&plugin=${encodeURIComponent(name)}`, 303);
});

pluginPages.post("/:name/remove", async (c) => {
  const { me, options } = c.var;
  const name = c.req.param("name");
  if (!options.pluginShelf) return c.notFound();
  await options.pluginShelf.remove(me, name);
  return c.redirect(`/admin/plugins?done=removed&plugin=${encodeURIComponent(name)}`, 303);
});

/** The plugin's hooks that a service sends to (D-206). */
const hooksFrom = (c: Context<AdminEnv>, name: string, service: string) => {
  const { options } = c.var;
  return Object.entries(options.plugins?.status(name).plugin.info.webhooks ?? {})
    .filter(([, h]) => h.from === service)
    .map(([hook]) => hook);
};

/** Where a plugin sends things: what's still needed, the owner's keys, and its latest requests (D-117). */
const servicesCards = (
  c: Context<AdminEnv>,
  name: string,
  problem?: { service: string; text: string },
) => {
  const { broker, hidden, me, options, hasServices, originOf } = c.var;
  const host = options.plugins;
  if (!host || !hasServices(name)) return "";
  if (!host.reachesOut)
    return html`<section class="card" id="services">
      <h2>Outside services</h2>
      <p>This plugin contacts outside services, which is turned off on this site.</p>
      </section>`;
  const calls = broker.pluginCalls.find(me, name);
  return html`<section class="card" id="services"><h2>Outside services</h2>
    <p class="muted">The plugin can contact these and nothing else. It never sees your keys:
      ContentFlurry adds them, and only for the address they belong to.</p>
    ${host.services.find(me, name).map((s) => {
      const wrong = problem?.service === s.service ? problem.text : "";
      const id = `service-${s.service}`;
      return html`<form method="post" action="/admin/plugins/${name}/services/${s.service}" class="service" autocomplete="off">${hidden(c)}
        <h3>${s.asksHost ? s.service : s.host} <span class="badge">${s.ready ? "Ready" : s.optional ? "Optional" : s.host ? "Needs a key" : "Needs an address"}</span></h3>
        <p class="muted">The plugin says this is to: “${s.why}”</p>
        ${wrong ? html`<p class="warning" role="alert">${wrong}</p>` : ""}
        ${s.asksHost ? html`<label for="${id}-host">Address</label>${s.help ? html`<p class="muted" id="${id}-help">${s.help}</p>` : ""}<input id="${id}-host" name="host" value="${s.host ?? ""}" placeholder="api.example.com" required spellcheck="false" autocapitalize="none" ${s.help ? html`aria-describedby="${id}-help"` : ""} />` : ""}
        ${s.key ? html`<label for="${id}-key">${s.key.label}</label>${s.key.url ? html`<p class="muted">Find it at <a href="${s.key.url}" target="_blank" rel="noopener noreferrer">${s.key.url}</a></p>` : ""}${s.key.account ? html`<textarea id="${id}-key" name="key" rows="4" class="code" autocomplete="off" spellcheck="false" placeholder="${s.key.saved ? "Saved. Paste a new one to replace it" : '{"type": "service_account", …}'}" ${s.key.saved ? "" : "required"}></textarea>` : html`<input id="${id}-key" type="password" name="key" autocomplete="off" spellcheck="false" placeholder="${s.key.saved ? "Saved. Type a new one to replace it" : ""}" ${s.key.saved ? "" : "required"} />`}` : ""}
        ${s.signs ? html`<label for="${id}-signing">${s.signs.label}</label>${s.signs.url ? html`<p class="muted">Find it at <a href="${s.signs.url}" target="_blank" rel="noopener noreferrer">${s.signs.url}</a></p>` : ""}<input id="${id}-signing" type="password" name="signing" autocomplete="off" spellcheck="false" placeholder="${s.signs.saved ? "Saved. Type a new one to replace it" : ""}" ${s.signs.saved ? "" : "required"} />` : ""}
        ${hooksFrom(c, name, s.service).map(
          (
            hook,
          ) => html`<p class="muted">Where ${s.asksHost ? s.service : s.host} sends “${hook}” to. Paste it into the service:</p>
          <div class="copy-row"><input readonly class="mono" value="${originOf(c)}/_hook/${name}/${hook}" aria-label="Address for “${hook}”" /><button type="button" data-copy hidden>Copy</button></div>`,
        )}
        ${s.asksHost || s.key || s.signs ? html`<div class="actions"><button class="${s.ready ? "" : "primary"}" aria-label="Save ${s.asksHost ? s.service : s.host}">Save</button></div>` : ""}
      </form>`;
    })}</section>
    <section class="card"><h2>Latest requests</h2>
    <p class="muted">Kept for ${keepCallDays} days. What was sent isn't kept, since it could be about someone.</p>
    ${
      calls.length
        ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Address</th><th>Result</th></tr></thead><tbody>${calls.map(
            (x) =>
              html`<tr>
                <td>${when(x.at)}</td>
                <td>${x.method} ${x.host}</td>
                <td>${x.problem ?? (x.status === null ? "No answer yet" : `${x.status >= 200 && x.status < 300 ? "Worked" : x.status === 401 || x.status === 403 ? "Refused. Check the key" : "Didn't work"} (${x.status})`)}</td>
                </tr>`,
          )}</tbody></table></div>`
        : html`<p>None yet.</p>`
    }</section>`;
};

// What the owner can change about a plugin without touching its code (D-103).
const pluginSettingsPage = (
  c: Context<AdminEnv>,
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
  const { broker, hidden, me, missingServices, options, page, pluginLabel, settingsPicker } = c.var;
  // Asks the broker first: only people who manage plugins see this.
  broker.extensions.find(me, "plugin");
  const { plugin } = (options.plugins as PluginHost).status(name);
  const declared = plugin.info.settings;
  const saved = broker.plugins.settings(name);
  const label = pluginLabel(name);
  const done = problems.length || service ? undefined : c.req.query("done");
  const action = `/admin/plugins/${name}/settings`;
  return page(c, {
    title: `${label} settings`,
    back: ["Plugins", "/admin/plugins"],
    lede: "Changes show on your site as soon as you save.",
    status: problems.length || service ? 400 : 200,
    body: html`${
      done
        ? html`<section class="card theme-updated" role="status">
      <h2>${done === "original" ? "Back to the original settings" : done === "cleared" ? "Cleared" : done === "service" ? "Saved" : "Settings saved"}</h2>${done === "cleared" ? html`<p>It starts again at 0.</p>` : done === "service" ? html`<p>${missingServices(name).length ? `It still needs ${missingServices(name)[0]}.` : `${label} has what it needs to contact its services.`}</p>` : pluginPlace(c, name) || html`<p>Your site uses them now.</p>`}</section>`
        : ""
    }
      ${
        problems.length
          ? html`<section class="card error" role="alert">
        <h2>Nothing is saved yet</h2>
        <ul>${problems.map((x) => html`<li>${x}</li>`)}</ul>
        </section>`
          : ""
      }
      ${
        hasSettings(c, name)
          ? html`<section class="card"><form method="post" action="${action}">${hidden(c)}
        ${settingsPicker(declared, sent ?? saved)}
        <div class="actions"><button class="primary">Save settings</button><a class="button" href="/admin/plugins">Cancel</a></div></form></section>`
          : ""
      }
      ${eventsCard(c, name)}
      ${servicesCards(c, name, service)}
      ${
        Object.keys(saved).length
          ? html`<form method="post" action="${action}" data-confirm="Put every setting of ${label} back to how it came? What you typed here is lost." data-confirm-action="Use the original settings">${hidden(c)}<input type="hidden" name="reset" value="1" /><button class="quiet">Use the original settings</button></form>`
          : ""
      }`,
  });
};
/** How often the plugin's events happened, for the pages with the most (D-239). */
const eventsCard = (c: Context<AdminEnv>, name: string) => {
  const { broker, hidden, me } = c.var;
  const all = Object.entries(eventsOf(c, name)).map(([event, { label, choices, onePer }]) => ({
    event,
    label,
    several: choices !== undefined,
    once: onePer !== undefined,
    top: broker.insights.forOwner(me, { plugin: name, name: event }),
  }));
  if (!all.length) return "";
  const happened = all.filter(({ top }) => top.length);
  return html`<section class="card" id="counted"><h2>What it counts</h2>
    ${all.some(({ once }) => once) ? html`<p class="muted">What people press counts once for each of them. Nobody can see who it was here.</p>` : ""}
    ${happened.length ? "" : html`<p>Nothing yet. It shows here once something is counted.</p>`}
    ${happened.map(
      ({ event, label, several, top }) => html`<h3>${label}</h3>
      <div class="table-wrap"><table><thead><tr><th>Page</th><th>How many</th>${several ? html`<th>Which</th>` : ""}</tr></thead><tbody>${top.map(
        ({ id, title, total, by }) =>
          html`<tr><td>${id ? html`<a href="/admin/edit/${id}">${title}</a>` : "The whole site"}</td><td>${total}</td>${
            several
              ? html`<td>${Object.entries(by)
                  .sort(([, a], [, b]) => b - a)
                  .map(([value, n]) => `${value}: ${n}`)
                  .join(", ")}</td>`
              : ""
          }</tr>`,
      )}</tbody></table></div>
      <form method="post" action="/admin/plugins/${name}/counted" data-confirm="Clear “${label}” everywhere? It starts again at 0, and can't be undone." data-confirm-action="Clear">${hidden(c)}<input type="hidden" name="event" value="${event}" /><button class="quiet">Clear “${label}”</button></form>`,
    )}</section>`;
};
/** Let a plugin do less with content than it asked for: no more than a role, which the owner makes. */
const withinRole = (
  c: Context<AdminEnv>,
  name: string,
  label: string,
  permissions: readonly string[],
  role: string | null,
) => {
  const { broker, hidden, me } = c.var;
  const roles = broker.roles.find(me).filter(({ id }) => id !== "owner");
  if (role === null && !permissions.some((p) => p.startsWith("allow:") || p === "doc")) return "";
  const chosen = roles.find(({ id }) => id === role)?.name;
  return html`<details class="plugin-role"><summary>${chosen ? html`Limited to what the role “${chosen}” may do` : "Let it do less"}</summary>
    <form method="post" action="/admin/plugins/${name}">${hidden(c)}
      <div class="field"><label for="role-${name}">Limit ${label} to a role</label>
        <select id="role-${name}" name="role" aria-describedby="role-${name}-about"><option value="">No limit: all it asked for</option>${roles.map(({ id, name }) => html`<option value="${id}"${id === role ? raw(" selected") : ""}>${name}</option>`)}</select>
        <p class="muted" id="role-${name}-about">With a role, it only sees and changes the content that role opens too, down to
          single fields and conditions. If none fits, <a href="/admin/roles?new">make one for it</a>.</p>
          </div>
      <div class="actions"><button name="action" value="within">Save</button></div>
    </form></details>`;
};
const eventsOf = (c: Context<AdminEnv>, name: string) => {
  const { options } = c.var;
  return options.plugins?.has(name) ? options.plugins.status(name).plugin.info.insights : {};
};
pluginPages.post("/:name/counted", (c) => {
  const { broker, me } = c.var;
  const name = c.req.param("name");
  const event = String(formData(c).event ?? "");
  if (!Object.hasOwn(eventsOf(c, name), event)) return c.notFound();
  broker.insights.clear(me, { plugin: name, name: event });
  broker.insights.rank();
  return c.redirect(`/admin/plugins/${name}/settings?done=cleared#counted`, 303);
});
const hasSettings = (c: Context<AdminEnv>, name: string) => {
  const { options } = c.var;
  return (
    Boolean(options.plugins?.has(name)) &&
    Object.keys(options.plugins?.status(name).plugin.info.settings ?? {}).length > 0
  );
};
// A plugin's own admin page: the plugin says what's on it, and core draws it (charts included).
pluginPages.get("/:name/pages/:page", async (c) => {
  const { broker, me, page, options, pluginLabel, manages } = c.var;
  const { name, page: pageName } = c.req.param();
  const info = options.plugins?.has(name) ? options.plugins.status(name).plugin.info : null;
  if (!options.plugins || !info || !Object.hasOwn(info.admin, pageName)) return c.notFound();
  broker.plugins.checkMayOpenPage(me, name, pageName);
  const asked = Object.fromEntries(new URL(c.req.url).searchParams);
  try {
    const drawn = await options.plugins.pages.draw(name, pageName, asked);
    return page(c, {
      title: drawn.title,
      ...(drawn.lede ? { lede: drawn.lede } : {}),
      body: html`<div class="plugin-page">${raw(drawn.html)}</div>`,
    });
  } catch (err) {
    // Turned off, or waiting for approval: that says itself what to do.
    if (isContentFlurryError(err, "CF-PLG002")) throw err;
    return page(c, {
      title: info.admin[pageName]?.title ?? "",
      status: 500,
      body: html`<section class="card error" role="alert"><h2>This page didn't work</h2>
        <p>Something went wrong in the ${pluginLabel(name)} plugin. The rest of your site isn't affected.</p>
        ${manages() && err instanceof Error ? html`<p class="muted">${err.message}</p>` : ""}
        <div class="actions"><a class="button primary" href="${c.req.path}">Try again</a></div></section>`,
    });
  }
});

pluginPages.get("/:name/settings", (c) => {
  const { hasServices } = c.var;
  const name = c.req.param("name");
  if (!hasSettings(c, name) && !hasServices(name) && !Object.keys(eventsOf(c, name)).length)
    return c.notFound();
  return pluginSettingsPage(c, name);
});
pluginPages.post("/:name/settings", (c) => {
  const { me, options } = c.var;
  const name = c.req.param("name");
  if (!options.plugins || !hasSettings(c, name)) return c.notFound();
  const body = formData(c);
  const reset = body.reset === "1";
  const declared = options.plugins.status(name).plugin.info.settings;
  const sent = reset ? {} : sentOptions(declared, body);
  const problems = options.plugins.settings.save(me, name, sent);
  if (problems.length) return pluginSettingsPage(c, name, { sent, problems });
  return c.redirect(`/admin/plugins/${name}/settings?done=${reset ? "original" : "settings"}`, 303);
});

pluginPages.post("/:name/services/:service", (c) => {
  const { me, options, hasServices } = c.var;
  const { name, service } = c.req.param();
  if (!options.plugins || !hasServices(name)) return c.notFound();
  const body = formData(c);
  const [text] = options.plugins.services.save(me, name, service, {
    host: String(body.host ?? ""),
    key: String(body.key ?? ""),
    signing: String(body.signing ?? ""),
  });
  if (text) return pluginSettingsPage(c, name, { service: { service, text } });
  return c.redirect(`/admin/plugins/${name}/settings?done=service`, 303);
});

pluginPages.post("/:name/problems", (c) => {
  const { broker, me } = c.var;
  const again = formData(c).action === "again";
  const name = c.req.param("name");
  if (again) broker.pluginJobs.retry(me, name);
  else broker.pluginJobs.dismiss(me, name);
  return c.redirect(`/admin/plugins?done=${again ? "tryingAgain" : "dismissed"}`, 303);
});

pluginPages.post("/:name", (c) => {
  const { broker, me, options } = c.var;
  const name = c.req.param("name");
  if (!options.plugins?.has(name)) return c.notFound();
  const status = options.plugins.status(name);
  const action = String(formData(c).action ?? "");
  if (action === "within")
    broker.plugins.stayWithin(me, name, String(formData(c).role ?? "") || null);
  else if (action === "approve") {
    // Only what was on the page: a new version may have asked for more since.
    const seen = shown(c);
    broker.plugins.approve(
      me,
      name,
      status.plugin.info.permissions.filter((p) => seen.includes(p)),
    );
    // What people chose before, such as hearts from an old site, shows at once.
    broker.insights.rank();
  } else if (action === "off") {
    broker.plugins.turnOff(me, name);
    broker.insights.rank();
  }
  return c.redirect("/admin/plugins");
});
