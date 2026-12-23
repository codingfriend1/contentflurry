import {
  ContentFlurryError,
  htmlToText,
  isContentFlurryError,
  isOwner,
  typeName as label,
  logoMark,
  wordsFor,
} from "@contentflurry/core";
import {
  type ExportFile,
  fieldsOf,
  type ImportReport,
  importWordPress,
  readWordPress,
  type WordPressSite,
  writersOf,
} from "@contentflurry/import-wordpress";
import type { FieldDef } from "@contentflurry/schema";
import type { Context, Hono } from "hono";
import { html, raw } from "hono/html";
import { deviceOf as device } from "../device.ts";
import { zonePicker } from "../form-fields.ts";
import { heldMinutes } from "../frame.ts";
import type { Html } from "../html.ts";
import { readFields } from "../read-form.ts";
import { andList, countOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";
import { fieldAnswers, fieldQuestions, likeAnswers, pressed } from "./import-fields.ts";
import { typeAnswers, typeQuestions } from "./import-types.ts";
import { missingPages } from "./theme.ts";

// The owner's first visit: a passkey, then moving in, then the site's name. Each step can be skipped,
// and nothing is kept about which were: Home offers whatever is still missing.
const welcomeSteps = ["Your passkey", "Your content", "Your site"];

/** The first visit, moving in from WordPress, and comparing with the old site. */
export function importRoutes(app: Hono, admin: Admin): void {
  const {
    hidden,
    me,
    page,
    notFor,
    broker,
    content,
    fieldInput,
    options,
    fail,
    holdForm,
    takeHeld,
  } = admin;
  const { pluginLabel } = admin;

  /** What old hearts and likes can be added to. */
  const presses = () =>
    likeAnswers((options.plugins?.find() ?? []).map(({ plugin }) => plugin.info));

  /** Plugins with content types or hearts that old content could go to, once the owner approves them. */
  const waiting = () =>
    (options.plugins?.find() ?? []).flatMap(({ plugin: { info }, state, unapproved }) => {
      if (state.status === "disabled" || (state.status === "active" && !unapproved.length))
        return [];
      const brings = [
        ...Object.keys(info.types)
          .filter((type) => info.types[type]?.route)
          .map((type) => wordsFor(type, info.types[type]).many.toLowerCase()),
        ...pressed(info.insights).map(([, { label }]) => label.toLowerCase()),
      ];
      return brings.length ? [{ name: info.name, brings }] : [];
    });

  const choices = (c: Context, first: Html, more: Html, welcome: boolean) => html`
      ${hidden(c)}
      ${welcome ? html`<input type="hidden" name="welcome" value="1" />` : ""}
      ${first}
      <label class="check"><input type="checkbox" name="publish" value="1" checked /> Publish what's published on the old site.
        Untick this to check everything as drafts first</label>
      <label class="check"><input type="checkbox" name="comments" value="1" checked /> Bring its comments:
        the name each person gave, what they wrote and when</label>
      ${more}`;

  /** The two ways in. An address is the least work, and a file has what was never published. */
  const importForms = (
    c: Context,
    { url = "", welcome = false } = {},
  ) => html`${waiting().map(({ name, brings }) => html`<p class="notice"><strong>The ${pluginLabel(name)} plugin is waiting for your approval.</strong> It's for ${andList(brings)}. If your old site had those, <a href="/admin/plugins#plugin-${name}">approve it first</a>, so they work as soon as they're here.</p>`)}<section class="card">
      <h2>From its address</h2>
      <p>Copies what visitors can see: posts, pages, categories, tags, images, comments and the menu. You don't need to sign in to WordPress.</p>
      <form method="post" action="/admin/import" data-busy="Copying your site. This can take a minute or two…">
        ${choices(
          c,
          html`<label for="url">Address of your WordPress site</label>
          <input id="url" name="url" type="url" required placeholder="https://example.com" value="${url}" />`,
          html``,
          welcome,
        )}
        <button class="primary">Copy my site</button>
      </form>
    </section>
    <section class="card">
      <h2>From an export file</h2>
      <p>Also has what visitors can't see: drafts, private and scheduled posts, and comments waiting for approval.
        Those arrive as drafts, and the comments still wait.</p>
      <ol>
        <li>In your WordPress admin, open <strong>Tools → Export</strong>.</li>
        <li>Leave <strong>All content</strong> chosen, and choose <strong>Download Export File</strong>. (<a href="https://wordpress.org/documentation/article/tools-export-screen/" target="_blank" rel="noopener noreferrer">WordPress's own steps</a>, or <a href="https://wordpress.com/support/export/" target="_blank" rel="noopener noreferrer">those for WordPress.com</a>)</li>
        <li>Choose that file here. If yours came in parts, choose them all.</li>
      </ol>
      <form method="post" action="/admin/import" enctype="multipart/form-data" data-busy="Copying your site. This can take a minute or two…">
        ${choices(
          c,
          html`<label for="files">Export file, ending in .xml</label>
          <input id="files" name="files" type="file" accept=".xml,text/xml,application/xml" multiple required />`,
          html`<label class="check"><input type="checkbox" name="images" value="1" checked /> Copy its images. The file only says
            where they are, so your old site has to be online</label>
          <label class="check"><input type="checkbox" name="addresses" value="1" checked /> Keep the email addresses of people who commented.
            Your site never shows them. Someone who signs in here with the same address can edit and delete what they wrote, and hears
            when someone answers</label>`,
          welcome,
        )}
        <p>If your posts have custom fields, you choose where each goes before anything is copied.</p>
        <p class="muted">The file also has usernames, IP addresses and the email addresses of people with an account there.
          None of that is kept, and neither is the file.</p>
        <button class="primary">Import the file</button>
      </form>
    </section>`;

  /** What was read from the old site, waiting here while someone says who wrote it. */
  type Held = { site: WordPressSite; images: boolean };

  const addWriter = (name: string) =>
    broker.staff.create(me(), {
      name: name || "Old author",
      publicName: name,
      ...(broker.roles.find(me()).some((r) => r.id === "writer") ? { role: "writer" } : {}),
    }).id;

  const whoWrote = (c: Context, kept: string, site: WordPressSite, welcome: boolean) => {
    const writers = writersOf(site);
    const people = broker.staff.find(me());
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const mine = broker.staff.byline(me().id);
    const form = html`${writers.map((w, i) => {
      const name = w.name || `Author ${i + 1}, whose name isn't shown there`;
      const known = w.name
        ? people.find((x) => same(x.name, w.name) || same(broker.staff.publicName(x.id), w.name))
        : undefined;
      const first = known?.id ?? (writers.length === 1 ? me().id : "new");
      const title = htmlToText(w.items[0]?.title?.rendered ?? "");
      return html`<div class="field"><label for="writer-${w.id}">${name}</label>
            <p class="muted" id="about-${w.id}">${countOf(w.items.length, "post or page", "posts and pages")}${title ? `, such as “${title}”` : ""}</p>
            <select id="writer-${w.id}" name="writer_${w.id}" aria-describedby="about-${w.id}">
              <option value="${me().id}" ${first === me().id ? "selected" : ""}>Me</option>
              <option value="new" ${first === "new" ? "selected" : ""}>A new account${w.name ? ` for ${w.name}` : ""}</option>
              ${people.filter((x) => x.id !== me().id).map((x) => html`<option value="${x.id}" ${first === x.id ? "selected" : ""}>${x.name}</option>`)}
            </select></div>`;
    })}
        <p class="muted">A new account can't sign in until you make a
          sign-in link for it under <strong>Staff</strong>. What's yours says it's by “${mine}”${broker.staff.publicName(me().id) ? "" : html` until you choose a public name on <a href="/admin/account#public-name" target="_blank" rel="noopener">your account</a>`}.</p>`;
    return ask(
      c,
      kept,
      welcome,
      writers.length === 1 ? "Who wrote this?" : "Who wrote these?",
      "Nothing is copied yet. Say who each author of the old site is here, so every post names the right one.",
      form,
      site.kinds.length || fieldsOf(site).fields.length ? "Next" : "Import",
    );
  };

  /** A question before anything is copied, with what was answered so far. */
  const ask = (
    c: Context,
    kept: string,
    welcome: boolean,
    heading: string,
    lede: string,
    questions: Html,
    go = "Import",
    keepTypes = false,
  ) => {
    const answered = Object.entries(formData(c)).filter(
      ([name, value]) =>
        (["publish", "comments", "addresses"].includes(name) && value === "1") ||
        name.startsWith("writer_") ||
        (keepTypes && (name === "types" || name.startsWith("kind"))),
    );
    const form = html`<form method="post" action="/admin/import" data-busy="${go === "Import" ? "Copying your site. This can take a minute or two…" : "One moment…"}">
        ${hidden(c)}
        <input type="hidden" name="_kept" value="${kept}" />
        ${answered.map(([name, value]) => html`<input type="hidden" name="${name}" value="${String(value)}" />`)}
        ${welcome ? html`<input type="hidden" name="welcome" value="1" />` : ""}
        ${questions}
        <button class="primary">${go}</button>
      </form>`;
    return welcome
      ? welcomePage(
          c,
          2,
          html`<section class="card"><h1>${heading}</h1><p>${lede}</p>${form}</section>`,
        )
      : page(c, { title: heading, lede, body: html`<section class="card">${form}</section>` });
  };

  const wrong = (problem: unknown) =>
    html`<p class="warning" role="alert">${isContentFlurryError(problem) ? `${problem.message} ${problem.fix}` : "That didn't work. Try again."}</p>`;
  const importPage = (c: Context, url = "", problem?: unknown) =>
    page(c, {
      title: "Import",
      heading: "Import from WordPress",
      lede: "Nothing changes on the old site. A new site keeps your old addresses, like /articles/my-post, and any that change redirect. Do it again, either way, and only what's new is added.",
      status: problem ? 400 : 200,
      body: html`${problem ? wrong(problem) : ""}${importForms(c, { url })}`,
    });

  app.get("/admin/import", (c) =>
    broker.may(me(), "write", "settings")
      ? importPage(c)
      : notFor(c, "import a site", "manage settings"),
  );
  const welcomePage = (c: Context, step: number, body: Html, status = 200) =>
    page(c, {
      title: welcomeSteps[step - 1] ?? "Welcome",
      heading: false,
      status,
      script: step === 1 ? "passkey" : false,
      menu: false,
      body: html`<div class="welcome">
        <p class="welcome-mark">${raw(logoMark)}ContentFlurry</p>
        <ol class="welcome-steps" aria-label="Setting up">${welcomeSteps.map((s, i) => html`<li ${i + 1 === step ? html`aria-current="step"` : ""} class="${i + 1 < step ? "done" : ""}">${s}</li>`)}</ol>
        ${body}
      </div>`,
    });
  const moveIn = (c: Context, url = "", problem?: unknown) =>
    welcomePage(
      c,
      2,
      html`<section class="card">
        <h1>Are you moving from WordPress?</h1>
        <p>ContentFlurry can copy your posts, pages, images and menu.
          It only reads your old site, so nothing there changes, and your pages keep their addresses.</p>
        ${problem ? wrong(problem) : ""}
      </section>
      ${importForms(c, { url, welcome: true })}
      <p class="welcome-skip"><a class="button" href="/admin/welcome?step=3">No, start with an empty site</a></p>`,
      problem ? 400 : 200,
    );

  app.get("/admin/welcome", async (c) => {
    const p = me();
    if (!isOwner(p)) return c.redirect("/admin");
    const site = await content.site.get({ query: {} }, { drafts: true });
    const hasKey = broker.passkeys.find(p).length > 0;
    // Someone coming back to a site that's set up, such as after losing a passkey, goes straight there.
    if (!c.req.query("step") && site)
      return c.redirect(hasKey ? "/admin" : "/admin/account?welcome=1");
    const step = Number(c.req.query("step")) || (hasKey ? 2 : 1);
    if (step === 1)
      return welcomePage(
        c,
        1,
        html`<section class="card" data-passkey-area>
          <h1>Welcome. First, let's make sure you can get back in.</h1>
          <p>A passkey signs you in with your fingerprint, your face or this device's PIN.
            There's no password to remember, and nothing that can be stolen from your site.</p>
          ${
            hasKey
              ? html`<p class="notice">You have a passkey. You can go on.</p>`
              : html`<form data-passkey-register hidden>
                ${hidden(c)}
                <input type="hidden" name="next" value="/admin/welcome" />
                <input type="hidden" name="name" value="${device(c) || "This device"}" />
                <button class="primary">Add a passkey</button>
              </form>
              <p class="muted" data-passkey-status role="status"></p>`
          }
        </section>
        <p class="welcome-skip"><a class="button" href="/admin/welcome?step=2">${hasKey ? "Next" : "Do this later"}</a></p>`,
      );
    if (step === 2) return moveIn(c);
    if (step === 3) {
      const field = (name: string) => broker.types.site?.fields[name] as FieldDef;
      return welcomePage(
        c,
        3,
        html`<section class="card">
          <h1>${site ? "Check your site's details" : "What's your site called?"}</h1>
          <form method="post" action="/admin/welcome">
            ${hidden(c)}
            ${fieldInput("title", field("title"), site?.title)}
            ${fieldInput("tagline", field("tagline"), site?.tagline)}
            <div class="field"><label for="f-timezone">Time zone</label>${zonePicker("f-timezone", "timezone", site?.timezone, true)}
              <p class="muted">${String(site?.timezone ?? "").startsWith("Etc/") ? "From your old site. Search for your city instead, so daylight saving is right." : "Decides the day shown on a post, and the times you see here."}</p>
                </div>
            ${fieldInput("hideFromSearch", field("hideFromSearch"), site?.hideFromSearch)}
            ${
              options.updates
                ? html`<input type="hidden" name="updatesAsked" value="1" /><label class="check"><input type="checkbox" name="updates" value="1" ${broker.updates.get(p).wanted ? "checked" : ""} /> Tell me when there's a new version of ContentFlurry</label>
                  <p class="muted">We recommend it, because security fixes arrive this way.
                    Once a day your site asks npm, where ContentFlurry is published, for the newest version number.
                    Nothing about you or your visitors is sent, but npm sees your server's address.</p>`
                : ""
            }
            <button class="primary">Finish</button>
          </form>
        </section>
        <p class="welcome-skip"><a class="button" href="/admin/welcome?step=4">Do this later</a></p>`,
      );
    }
    const posts = await content.posts.find({ drafts: true }).count();
    const next = (href: string, name: string, text: string) =>
      html`<li><div><strong>${name}</strong> <span class="muted">${text}</span></div><a class="button" href="${href}">Open</a></li>`;
    return page(c, {
      title: site ? "You're set up" : "Finding your way around",
      lede: "Here's where things are. Everything stays a draft until you publish it, and you can undo any change from its history.",
      body: html`<section class="card"><h2>Good places to start</h2><ul class="list attention">
          ${posts ? next("/admin/compare", "Compare with your old site", "See each old page beside its new one.") : next("/admin/new/posts", "Write your first post", "Under Content, with your pages, images and menus.")}
          ${next("/admin/theme", "Choose how it looks", "Under Design: themes, colors and fonts, with a live preview.")}
          ${next("/admin/singleton/menus", posts ? "Check your menu" : "Make a menu", "The links at the top of your site.")}
          ${next("/admin/claude", "Decide what Claude can do", "It can only make drafts until you say otherwise.")}
          ${next("/admin/area/settings", "Look through the settings", "Addresses, search engines, email and more.")}
        </ul></section>
        <p><a class="button primary" href="/admin">Go to your site's Home</a> <a class="button" href="/" target="_blank" rel="noopener">View your site</a></p>`,
    });
  });
  app.post("/admin/welcome", async (c) => {
    const p = me();
    const def = broker.types.site;
    if (!def) return c.notFound();
    const body = formData(c);
    const all = readFields(def, body);
    const data = Object.fromEntries(
      ["title", "tagline", "timezone", "hideFromSearch"].map((n) => [n, all[n]]),
    );
    const now = await content.site.get({ query: {} }, { drafts: true });
    const saved = now ? await content.site.update(now.id, data) : await content.site.create(data);
    if (saved.status !== "published") await content.site.publish(saved.id);
    if (options.updates && body.updatesAsked === "1") {
      broker.updates.update(p, { wanted: body.updates === "1" });
      if (body.updates === "1") void options.updates.check();
    }
    return c.redirect("/admin/welcome?step=4", 303);
  });

  app.post("/admin/import", async (c) => {
    const body = formData(c);
    const welcome = body.welcome === "1";
    const url = String(body.url ?? "");
    const files = [body.files ?? []].flat().filter((x): x is File => x instanceof File);
    const picked = typeof body._kept === "string" ? body._kept : "";
    let report: ImportReport;
    try {
      if (body.publish === "1")
        broker.confirmBefore(
          me(),
          Object.keys(broker.types).map((t) => ["publish", t] as const),
          "publish what's imported",
        );
      const read = async (file: File): Promise<ExportFile> => ({
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      let held: Held | null;
      const people = new Map<number, string>();
      const chosen = Object.entries(body).flatMap(([name, value]) =>
        name.startsWith("writer_") ? [[Number(name.slice(7)), String(value)] as const] : [],
      );
      if (picked) {
        // Asked before what was read is taken out, so it's still there after they confirm.
        if (chosen.some(([, who]) => who !== me().id)) broker.staff.mayAdd(me());
        held = takeHeld(c, picked) as Held | null;
        if (!held) throw new ContentFlurryError("CF-IMP006", { minutes: String(heldMinutes) });
      } else {
        held = {
          site: await readWordPress(
            broker,
            me(),
            files.length ? await Promise.all(files.map(read)) : url,
          ),
          images: !files.length || body.images === "1",
        };
        if (writersOf(held.site).length) return whoWrote(c, holdForm(c, held), held.site, welcome);
      }
      const { types, problem } = typeAnswers(broker, body);
      const typed = body.types === "1" && !problem ? null : typeQuestions(broker, held.site, body);
      if (typed)
        return ask(
          c,
          holdForm(c, held),
          welcome,
          "What else did you write there?",
          "Nothing is copied yet. Besides posts and pages, the old site had these. Choose what each becomes here, or leave it behind.",
          html`${problem ? html`<p class="warning" role="alert">That name can't be used: ${problem}.</p>` : ""}<input type="hidden" name="types" value="1" />${typed}`,
          fieldsOf(held.site).fields.length ? "Next" : "Import",
        );
      const answers = fieldAnswers(broker, held.site, body, presses());
      const questions =
        body.fields === "1" && !answers.problem
          ? null
          : fieldQuestions(broker, held.site, types, presses(), body);
      if (questions)
        return ask(
          c,
          holdForm(c, held),
          welcome,
          "Where do your custom fields go?",
          "Nothing is copied yet. The old site had fields of its own next to what you wrote. Choose where each goes here, or leave it behind.",
          html`${answers.problem ? html`<p class="warning" role="alert">That name can't be used: ${answers.problem}.</p>` : ""}<input type="hidden" name="fields" value="1" />${questions}`,
          "Import",
          true,
        );
      for (const [id, who] of chosen) {
        const writer = writersOf(held.site).find((w) => w.id === id);
        if (who === "new" && writer) people.set(id, addWriter(writer.name));
        else if (broker.staff.find(me()).some((x) => x.id === who)) people.set(id, who);
      }
      report = await importWordPress(broker, me(), held.site, {
        publish: body.publish === "1",
        comments: body.comments === "1",
        addresses: body.addresses === "1",
        images: held.images,
        authors: people,
        types,
        fields: answers.fields,
      });
    } catch (err) {
      if (isContentFlurryError(err, "CF-IMP"))
        return welcome ? moveIn(c, url, err) : importPage(c, url, err);
      // A browser can't choose a file again by itself, so it waits here while they confirm.
      return fail(c, err, { hold: files.length > 0 });
    }
    const { counts, others } = report;
    const { posts, pages, ...rest } = counts;
    const rows = [
      ...Object.entries({ posts, pages }),
      ...Object.entries(others).map(([type, n]) => [broker.kinds.called(type).many, n] as const),
      ...Object.entries(rest),
    ].map(([k, n]) => {
      return html`<li><span>${label(k)}</span><span class="muted">${n.created} added${n.alreadyImported ? `, ${n.alreadyImported} already here` : ""}${n.failed ? `, ${n.failed} failed` : ""}</span></li>`;
    });
    return page(c, {
      title: "Import finished",
      heading: html`Imported ${report.site.title || report.site.url}`,
      body: html`<section class="card">
          <ul class="list">${rows}</ul>
          <p>${report.published} items published. ${report.redirects} old ${report.redirects === 1 ? "address redirects" : "addresses redirect"} to the new ones.</p>
          ${welcome ? html`<p><a class="button primary" href="/admin/welcome?step=3">Next: check your site's details</a></p>` : ""}
          <p><a href="/" target="_blank" rel="noopener">View your site</a> · <a href="/admin/compare">Compare it with the old site</a> · <a href="/admin">Review drafts</a></p>
        </section>
        ${leftToDo(report, welcome)}
        ${
          report.notes.length
            ? html`<section class="card"><h2>Worth knowing</h2><ul>${report.notes.map((n) => html`<li>${n}</li>`)}</ul></section>`
            : ""
        }`,
    });
  });

  /** What an import can't settle by itself, each with where to do it. */
  function leftToDo(report: ImportReport, welcome: boolean): Html {
    const toPlugin = (name: string) =>
      options.plugins?.has(name)
        ? `/admin/plugins#plugin-${name}`
        : `/admin/plugins${options.pluginShelf?.entry(name) ? `/add/${name}` : ""}`;
    const steps: [says: string, href: string, go: string][] = [
      ...waiting().map(({ name, brings }): [string, string, string] => [
        `The ${pluginLabel(name)} plugin, which is for ${andList(brings)}, is waiting for your approval.`,
        toPlugin(name),
        "See what it asks for",
      ]),
      ...report.steps.flatMap(({ about, says, plugin = "" }): [string, string, string][] => {
        // The next page of the welcome asks for it.
        if (about === "timezone")
          return welcome ? [] : [[says, "/admin/singleton/site", "Check it"]];
        if (about === "comments") return [[says, "/admin/comments", "Open comments"]];
        const waits = waiting().some(({ name }) => name === plugin);
        return waits || options.plugins?.isActive(plugin)
          ? []
          : [[says, toPlugin(plugin), "See the plugin"]];
      }),
    ];
    const pages = missingPages({ ...admin, me: admin.me() });
    if (pages.length)
      steps.push([
        `Your theme has a design for ${pages.length === 1 ? "a page" : "pages"} your site doesn't have yet: ${andList(pages.map((x) => x.label))}.`,
        "/admin/theme#works-best",
        pages.length === 1 ? "Make it" : "Make them",
      ]);
    if (!broker.staff.publicName(me().id) && report.counts.posts.created)
      steps.push([
        `What's yours says it's by “${broker.staff.byline(me().id)}”. Choose the name visitors see.`,
        "/admin/account#public-name",
        "Choose a name",
      ]);
    if (!broker.subscribers.settings())
      steps.push([
        "Did people there get your posts by email? WordPress's export doesn't have them, but you can bring that list over too.",
        "/admin/subscribers/import",
        "Bring the list",
      ]);
    return steps.length
      ? html`<section class="card">
        <h2>Left to do</h2>
        <ul class="list attention">${steps.map(
          ([says, href, go]) => html`<li>
        <div>${says}</div>
        <a class="button" href="${href}">${go}</a></li>`,
        )}</ul>
        </section>`
      : html``;
  }

  // Side by side: the old site on the left, this site on the right. Old addresses redirect here,
  // so both frames load the same old path.
  app.get("/admin/compare", async (c) => {
    const p = me();
    const source = broker.imports.sources(p).find((s) => s.startsWith("wordpress:"));
    if (!source) {
      return page(c, {
        title: "Compare",
        heading: "Compare with your old site",
        body: html`<section class="card"><p>Import a site first, then compare its pages with this one here.</p>
          <p><a class="button" href="/admin/import">Import from WordPress</a></p></section>`,
      });
    }
    const oldBase = `https://${source.slice("wordpress:".length)}`;
    const oldPathOf = new Map<string, string>();
    for (const r of broker.redirects.find(p)) if (!oldPathOf.has(r.to)) oldPathOf.set(r.to, r.from);
    const latest = await content.posts.get({ query: {}, sort: { publishedAt: -1 } });
    const category = await content.categories.get({ query: {} });
    const about =
      (await content.pages.get({ query: { slug: "about" } })) ??
      (await content.pages.get({ query: {} }));
    const choices = [
      { label: "Home", path: "/" },
      ...(latest ? [{ label: "Newest post", path: latest.url ?? "" }] : []),
      ...(category ? [{ label: "A category", path: category.url ?? "" }] : []),
      ...(about ? [{ label: String(about.title ?? "A page"), path: about.url ?? "" }] : []),
    ];
    const asked = c.req.query("path");
    const path = asked && /^\/(?!\/)[^\s]*$/.test(asked) ? asked : "/";
    const oldPath = oldPathOf.get(path) ?? path;
    return page(c, {
      title: "Compare",
      heading: "Compare with your old site",
      frames: true,
      body: html`<nav class="tabs" aria-label="Pages to compare">
          ${choices.map((ch) => html`<a href="/admin/compare?path=${encodeURIComponent(ch.path)}" ${ch.path === path ? html`aria-current="page"` : ""}>${ch.label}</a>`)}
          <form method="get" action="/admin/compare" class="inline"><input name="path" value="${path}" aria-label="Address on this site" /><button>Compare</button></form>
        </nav>
        <div class="compare">
          <figure><figcaption>Old site · <a href="${oldBase}${oldPath}" target="_blank" rel="noopener noreferrer">${oldBase}${oldPath}</a></figcaption>
            <iframe src="${oldBase}${oldPath}" title="Old site" referrerpolicy="no-referrer" sandbox="allow-same-origin allow-scripts"></iframe></figure>
          <figure><figcaption>New site · <a href="${path}" target="_blank" rel="noopener">${path}</a></figcaption>
            <iframe src="${path}" title="New site"></iframe></figure>
        </div>`,
    });
  });
}
