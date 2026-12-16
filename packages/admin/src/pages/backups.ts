import {
  checkStorage,
  explainTrouble,
  isContentFlurryError,
  type StorageProviderId,
  storageProviderOf,
  storageProviders,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime, when } from "../dates.ts";
import { formData } from "../session.ts";
import { providerName, storageChoice, storageForm } from "../storage-form.ts";
import type { Admin } from "../tools.ts";

const backupReasons = {
  manual: "Made by you",
  daily: "Daily, automatic",
  "before-restore": "Taken before a restore",
  "before-update": "Taken before an update",
  "before-change": "Taken before content moved to new fields",
};

// Confirming comes before the forms. If it runs out while someone fills one in, `hold` keeps it.
type StorageView = Parameters<typeof storageForm>[0];

// Said on a page of its own: a restore changes everything, so nobody should have to wonder if it worked.
const restoredLink = (name: string, undo: string) =>
  `/admin/backups/restored?${new URLSearchParams({ name, undo })}`;

/** Backups, here and away from the server. */
export function backupRoutes(app: Hono, admin: Admin): void {
  const {
    options,
    manages,
    broker,
    me,
    button,
    page,
    hidden,
    confirmFirst,
    fail,
    takeHeld,
    holdForm,
    secret,
    originOf,
  } = admin;

  const awayCard = (c: Context) => {
    const { offsite } = options;
    if (!offsite || !manages()) return "";
    const a = broker.offsite(me());
    if (!a)
      return html`<section class="card"><h2>Keep a copy off this server</h2>
        <p>If this server is lost, the backups on it are lost too. Your site can send each backup to storage you have an account with, such as Cloudflare R2, Backblaze B2 or Amazon S3.</p>
        <p class="muted">Backups are locked before they leave. Only a recovery key that you keep can open them: not the storage company, and not someone who breaks into this server.</p>
        <div class="actions"><a class="button primary" href="/admin/backups/storage">Set it up</a></div></section>`;
    const place = html`<strong>${a.bucket}</strong> at ${providerName(a.endpoint)}`;
    if (!a.on)
      return html`<section class="card ${a.problem ? "error" : ""}"><h2>Keep a copy off this server</h2>
        ${
          a.problem
            ? html`<p role="alert">${a.problem}.</p><div class="actions"><a class="button primary" href="/admin/backups/storage">Change the settings</a></div>`
            : html`<p>The storage works: ${place}. One step is left: your recovery key. Nothing is sent before that.</p>
              <div class="actions">${button(c, "/admin/backups/key", "Make a recovery key", "primary")} <a class="button" href="/admin/backups/key/own">Use one I already have</a> <a class="button quiet" href="/admin/backups/storage">Change the storage</a></div>`
        }</section>`;
    const sending = offsite.sending();
    return html`<section class="card ${a.problem && !sending ? "error" : ""}"><div class="card-head"><h2>Off this server</h2><a class="button" href="/admin/backups/storage">Change</a></div>
      ${a.problem && !sending ? html`<p role="alert"><strong>The last backup didn't arrive.</strong> ${a.problem}. It's tried again every hour.</p>` : ""}
      ${sending ? html`<p role="status">Sending a backup now. The first one takes longest, because it has all your images. You can leave this page. <a href="/admin/backups">Check again</a></p>` : ""}
      <dl class="facts mail-facts"><dt>Kept in</dt><dd>${place}</dd>
        <dt>Last arrived</dt><dd>${a.sentAt ? localTime(a.sentAt) : "Nothing yet"}</dd></dl>
      <p class="muted">Daily ones are kept as long as the ones here. Backups you make yourself stay until you delete them in your storage.</p>
      <div class="actions"><a class="button" href="/admin/backups/stored">Restore from storage</a>
        ${sending ? "" : button(c, "/admin/backups/send", "Send the newest now")}
        ${button(c, "/admin/backups/key", "Make a new recovery key", "quiet", "Make a new recovery key? Once you've saved it, everything is sent again and locked with it. Keep the old key too, because backups made until then open only with that one.")}
        <a class="button quiet" href="/admin/backups/key/own">Use a key I already have</a>
        ${button(c, "/admin/backups/away-off", "Stop sending", "danger", "Stop sending backups off this server? What's already in your storage stays there. Keep your recovery key: it still opens those backups, and you can use it again if you set this up later.")}</div></section>`;
  };
  const storagePage = (
    c: Context,
    again?: Partial<StorageView> & { provider: StorageProviderId },
  ) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      const saved = broker.offsite(me());
      const using = saved && storageProviderOf(saved.endpoint);
      const asked = again?.provider ?? c.req.query("with") ?? using ?? "";
      const id = Object.hasOwn(storageProviders, asked) ? (asked as StorageProviderId) : null;
      const back = html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>`;
      if (!id || c.req.query("with") === "choose")
        return page(c, "Backup storage", html`${back}${storageChoice(using)}`);
      return page(
        c,
        id === "other" ? "Set up your storage" : `Set up ${storageProviders[id].name}`,
        html`${back}${storageForm({
          values: saved && using === id ? saved : {},
          problems: {},
          hasSecret: Boolean(saved && using === id),
          ...again,
          provider: id,
          hidden: hidden(c),
          working: Boolean(saved?.on && !saved.problem),
        })}`,
        again ? 400 : 200,
      );
    } catch (err) {
      if (again && isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      return fail(c, err);
    }
  };
  app.get("/admin/backups/storage", (c) => storagePage(c));
  app.post("/admin/backups/storage", (c) => storagePage(c));
  app.post("/admin/backups/storage/save", async (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    const body = formData(c);
    const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : "");
    const provider = Object.hasOwn(storageProviders, text("provider"))
      ? (text("provider") as StorageProviderId)
      : "other";
    try {
      // A secret key that was typed before, when something else had to be put right.
      const kept = text("_kept") ? takeHeld(c, text("_kept")) : null;
      if (!text("secretKey").trim() && typeof kept === "string") body.secretKey = kept;
      broker.mayChangeOffsite(me());
      const { settings, problems } = checkStorage(
        {
          endpoint: text("endpoint"),
          bucket: text("bucket"),
          accessKey: text("accessKey"),
          secretKey: text("secretKey"),
          region: text("region"),
        },
        provider,
      );
      const saved = broker.offsite(me());
      const hasSaved =
        saved?.endpoint === settings.endpoint && saved.accessKey === settings.accessKey;
      const { labels } = storageProviders[provider];
      if (!settings.secretKey && !hasSaved)
        problems.secretKey = saved
          ? `Paste the ${labels.secretKey} too, because the address or the ${labels.accessKey} changed.`
          : `Paste the ${labels.secretKey}. It's shown only once, when the key is made.`;
      const again = (problems: StorageView["problems"], trouble?: string) => {
        const keep = settings.secretKey && !problems.secretKey;
        return storagePage(c, {
          provider,
          problems,
          ...(trouble ? { trouble } : {}),
          // What's in the box for the key's ID may be a secret, so a wrong one isn't shown again.
          values: {
            ...settings,
            endpoint: settings.endpoint || text("endpoint"),
            region: text("region"),
            accessKey: problems.accessKey && !trouble ? "" : settings.accessKey,
          },
          hasSecret: Boolean(keep) || (hasSaved && !problems.secretKey),
          ...(keep ? { kept: holdForm(c, settings.secretKey) } : {}),
        });
      };
      if (Object.keys(problems).length) return again(problems);
      const trouble = await offsite.check(broker.offsiteToTry(me(), secret, settings));
      if (trouble) {
        const { field, text: why } = explainTrouble(trouble, settings, provider);
        return again(field ? { [field]: why } : {}, field ? "marked" : why);
      }
      broker.saveOffsite(me(), secret, settings, new URL(originOf(c)).hostname);
      if (broker.offsite(me())?.on) void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      return fail(c, err);
    }
  });

  const keyForm = (
    c: Context,
    wrong = false,
  ) => html`<form method="post" action="/admin/backups/key/confirm" class="access-form hook-form">${hidden(c)}
      ${wrong ? html`<p class="warning" role="alert">That isn't the key you were shown. Copy it again from where you saved it.</p>` : ""}
      <label>Paste the key from where you saved it <input name="key" type="password" required maxlength="200" autocomplete="off" spellcheck="false" /></label>
      <div class="actions"><button class="primary">I've saved it. Start sending backups</button></div></form>`;
  // A key from before, so someone who sets this up again has one key to keep instead of two.
  const ownKeyPage = (c: Context, wrong = "") =>
    page(
      c,
      "Use your recovery key",
      html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
        <div class="page-head"><div><h1>Use a recovery key you already have</h1>
          <p class="lede">Paste the key you saved when you set up backups before, here or on another ContentFlurry site. Then one key opens both the older backups and the new ones.</p></div></div>
        ${wrong ? html`<section class="card storage-problem" role="alert"><h2>That key can't be used</h2><p>${wrong}</p></section>` : ""}
        <form method="post" action="/admin/backups/key/own" class="setup-step card">${hidden(c)}
          <div class="field ${wrong ? "wrong" : ""}"><label for="own-key">Recovery key</label>
            <input id="own-key" name="key" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="own-key-help" ${wrong ? html`aria-invalid="true" autofocus` : ""} />
            <p class="muted" id="own-key-help">It starts with AGE-SECRET-KEY-1. This server uses it once to work out the half that locks backups, and doesn't keep it.</p></div>
          <p class="muted">If someone else may have seen this key, make a new one instead.</p>
          <div class="actions"><button class="primary">Use this key</button><a class="button quiet" href="/admin/backups">Cancel</a></div></form>`,
      wrong ? 400 : 200,
    );
  app.get("/admin/backups/key/own", (c) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      return broker.offsite(me()) ? ownKeyPage(c) : c.redirect("/admin/backups/storage");
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key/own", (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    try {
      broker.confirmRecoveryKey(
        me(),
        String(formData(c).key ?? ""),
        new URL(originOf(c)).hostname,
        true,
      );
      broker.backup(me(), "daily");
      void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-BAK001")
        return ownKeyPage(
          c,
          "Copy the whole key again from where you saved it. It starts with AGE-SECRET-KEY-1.",
        );
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key", (c) => {
    if (!options.offsite) return c.notFound();
    try {
      const key = broker.newRecoveryKey(me());
      return page(
        c,
        "Your recovery key",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <div class="page-head"><div><h1>Save your recovery key</h1>
            <p class="lede">This opens your backups if this server is ever lost. It's shown only now, and this server doesn't keep it.</p></div></div>
          <section class="card"><h2>1. Save it somewhere that isn't this server</h2>
            <p class="copy-row"><input readonly class="mono" value="${key}" aria-label="Your recovery key" autocomplete="off" /><button type="button" class="primary" data-copy hidden>Copy key</button></p>
            <p>Your password manager is a good place. Printing it works too.</p>
            <p class="muted"><strong>If you lose both this server and this key, nobody can open your backups.</strong> Anyone who has the key and gets into your storage can read them, so treat it like a password.</p></section>
          <section class="card"><h2>2. Show that you have it</h2>${keyForm(c)}</section>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/key/confirm", (c) => {
    const { offsite } = options;
    if (!offsite) return c.notFound();
    try {
      broker.confirmRecoveryKey(me(), String(formData(c).key ?? ""), new URL(originOf(c)).hostname);
      // A new one, so what's sent first is the site as it is now.
      broker.backup(me(), "daily");
      void offsite.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (!isContentFlurryError(err) || err.code !== "CF-BAK001") return fail(c, err);
      return page(
        c,
        "Your recovery key",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <section class="card"><h1>Show that you have your recovery key</h1>${keyForm(c, true)}</section>
          <section class="card"><h2>Didn't save it?</h2><p class="muted">Nothing has been locked with it yet, so you can simply make another.</p>
            <div class="actions">${button(c, "/admin/backups/key", "Make a new key")}</div></section>`,
        400,
      );
    }
  });
  app.post("/admin/backups/send", (c) => {
    try {
      broker.mayChangeOffsite(me());
      void options.offsite?.send();
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/backups/away-off", (c) => {
    try {
      broker.removeOffsite(me());
      return c.redirect("/admin/backups", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  // After a problem the same page comes back with the same choices, so only what was wrong is done again.
  const storedPage = async (
    c: Context,
    again?: { id: string; sure: boolean; key?: string; other?: string },
  ) => {
    if (!options.offsite) return c.notFound();
    try {
      broker.mayChangeOffsite(me());
      broker.backupFolder(me());
      const list = await options.offsite.list();
      const mine = broker.offsite(me())?.folder.split("/")[1];
      const others = list.some((b) => b.site !== mine);
      const unsure = again && !again.sure;
      return page(
        c,
        "Restore from storage",
        html`<p class="crumb"><a href="/admin/backups">← Backups</a></p>
          <div class="page-head"><div><h1>Restore from storage</h1>
            <p class="lede">The backup is brought back here and opened with your recovery key. Your site as it is now is backed up first, so you can undo this.</p></div></div>
          ${
            again
              ? html`<section class="card storage-problem" role="alert"><h2>Nothing was restored yet</h2>
                  ${again.other ? html`<p>${again.other}</p>` : ""}
                  ${
                    again.key || unsure
                      ? html`<ul class="problem-list">${again.key ? html`<li><a href="#away-recovery">Recovery key</a>: ${again.key}</li>` : ""}${unsure ? html`<li><a href="#away-sure">Confirm</a>: tick the box to say your site may be replaced.</li>` : ""}</ul>`
                      : ""
                  }<p class="muted">Your site hasn't changed.</p></section>`
              : ""
          }
          ${
            list.length
              ? html`<form method="post" action="/admin/backups/stored/restore" class="storage-form restore-form" data-busy="Bringing the backup back. This can take a few minutes. Keep this page open…">${hidden(c)}
                <section class="card setup-step"><h2><span>1</span> Choose a backup</h2>
                  <div class="field"><label for="away-which">Which backup?</label>
                    <select id="away-which" name="id" required>${list.slice(0, 200).map((b) => html`<option value="${b.id}" ${b.id === again?.id ? "selected" : ""}>${when(b.createdAt)} · ${backupReasons[b.reason]}${others ? ` · ${b.site}` : ""}</option>`)}</select></div></section>
                <section class="card setup-step"><h2><span>2</span> Paste its recovery key</h2>
                  <div class="field ${again?.key ? "wrong" : ""}"><label for="away-recovery">Recovery key</label>
                    <input id="away-recovery" name="key" type="password" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="AGE-SECRET-KEY-…" aria-describedby="${again?.key ? "away-recovery-problem " : ""}away-recovery-help" ${again?.key ? html`aria-invalid="true"` : ""} ${again && !again.other ? "autofocus" : ""} />
                    ${again?.key ? html`<p class="field-problem" id="away-recovery-problem">${again.key}</p>` : ""}
                    <p class="muted" id="away-recovery-help">The one you saved when you set up backups, not the secret key from your storage company. It's used for this and not kept${again ? ", so paste it again" : ""}.</p></div></section>
                <section class="card setup-step"><h2><span>3</span> Confirm</h2>
                  <p>Everything on your site now is replaced: content, settings, theme and plugin versions, and images. People and how they sign in stay as they are.</p>
                  <label class="must-tick"><input type="checkbox" id="away-sure" name="confirm" value="yes" required ${again?.sure ? "checked" : ""} /> <span><strong>Yes, replace my site with this backup</strong><br />You have to tick this before you can restore.</span></label></section>
                <div class="actions"><button class="primary">Restore this backup</button><a class="button quiet" href="/admin/backups">Cancel</a><span class="tick-first">Tick the box in step 3 first.</span></div></form>`
              : html`<section class="card"><p>${options.offsite.sending() ? "The first backup is still on its way. Come back in a few minutes." : "There are no backups in your storage yet."}</p></section>`
          }`,
        again ? 400 : 200,
      );
    } catch (err) {
      return fail(c, err);
    }
  };
  app.get("/admin/backups/stored", (c) => storedPage(c));
  app.post("/admin/backups/stored", (c) => storedPage(c));
  app.get("/admin/backups/stored/restore", (c) => c.redirect("/admin/backups/stored"));
  app.post("/admin/backups/stored/restore", async (c) => {
    const body = formData(c);
    if (!options.offsite) return c.notFound();
    const id = String(body.id ?? "");
    const sure = body.confirm === "yes";
    if (!sure) return storedPage(c, { id, sure });
    try {
      const name = await options.offsite.fetch(me(), id, String(body.key ?? ""));
      const undo = await broker.restore(me(), name);
      return c.redirect(restoredLink(name, undo.name), 303);
    } catch (err) {
      if (isContentFlurryError(err) && err.code === "CF-AUTH008")
        return confirmFirst(c, err, { hold: true });
      if (isContentFlurryError(err) && err.code === "CF-BAK002")
        return storedPage(c, { id, sure, key: `${err.message} ${err.fix}` });
      if (isContentFlurryError(err) && err.code === "CF-BAK003")
        return storedPage(c, { id, sure, other: `${err.message} ${err.fix}` });
      return fail(c, err);
    }
  });
  app.get("/admin/backups/restored", (c) => {
    try {
      const list = broker.backups(me());
      const now = list.find((b) => b.name === c.req.query("name"));
      const before = list.find((b) => b.name === c.req.query("undo"));
      if (!now) return c.redirect("/admin/backups");
      return page(
        c,
        "Your site is restored",
        html`<section class="card restored" role="status">
            <span class="restored-mark" aria-hidden="true">✓</span>
            <h1>Your site is restored</h1>
            <p class="lede">It's now as it was on <strong>${localTime(now.createdAt)}</strong>.</p>
            <p>${now.documents} ${now.documents === 1 ? "document" : "documents"} and ${now.mediaFiles} image ${now.mediaFiles === 1 ? "file" : "files"} are back, with the settings, theme and plugin versions from then. People and how they sign in haven't changed.</p>
            <div class="actions"><a class="button primary" href="/">See your site</a><a class="button" href="/admin">Go to Home</a></div></section>
          ${
            before
              ? html`<section class="card"><h2>Not what you wanted?</h2>
                  <p>Just before this, your site was backed up as it was then, with ${before.documents} ${before.documents === 1 ? "document" : "documents"}. You can go back to that copy now, or later under <a href="/admin/backups">Backups</a>.</p>
                  <form method="post" action="/admin/backups/restore" data-confirm="Go back to your site as it was just before this restore? It's backed up as it is now first." data-confirm-action="Undo the restore" data-busy="Putting your site back…">${hidden(c)}
                    <input type="hidden" name="name" value="${before.name}" /><input type="hidden" name="confirm" value="yes" />
                    <button>Undo this restore</button></form></section>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/backups", (c) => {
    const list = broker.backups(me());
    return page(
      c,
      "Backups",
      html`<h1>Backups</h1>
        <section class="card stack">
          <p>A backup is a copy of all your content, settings, theme and plugin versions, and images. One is made automatically every day; daily ones are kept for a week, then one a week for a month. Backups you make yourself are kept until you delete the folder.</p>
          <p class="muted">They're stored in the <code>backups</code> folder inside your site's data folder. Your own theme and plugin folders and <code>contentflurry.config.ts</code> aren't in them, so keep a copy of your site's folder too, such as in Git.</p>
          <div class="actions">${button(c, "/admin/backups/now", "Back up now", "primary")}</div>
        </section>
        ${awayCard(c)}
        <section class="card">
          <h2>Restore</h2>
          <p>Restoring puts the whole site back as it was at that time. Your site as it is now is backed up first, so you can undo a restore by restoring that copy.</p>
          ${
            list.length
              ? html`<ul class="list">
                ${list.map(
                  (b) => html`<li>
                    <span><strong>${when(b.createdAt)}</strong> · ${backupReasons[b.reason]}<br /><span class="muted">${b.documents} documents, ${b.mediaFiles} files, ${(b.bytes / 1_048_576).toFixed(1)} MB</span></span>
                    <form method="post" action="/admin/backups/restore" class="inline" data-confirm="Replace your whole site with the backup from ${when(b.createdAt)}? Your site as it is now is backed up first, so you can undo this." data-confirm-action="Restore this backup" data-danger data-busy="Restoring…">${hidden(c)}
                      <input type="hidden" name="name" value="${b.name}" />
                      <label><input type="checkbox" name="confirm" value="yes" required data-confirm-box /> Replace my site with this backup</label>
                      <button>Restore</button>
                    </form>
                  </li>`,
                )}
              </ul>`
              : html`<p class="muted">No backups yet.</p>`
          }
        </section>`,
    );
  });

  app.post("/admin/backups/now", (c) => {
    try {
      broker.backup(me());
      void options.offsite?.send();
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/backups");
  });

  app.post("/admin/backups/restore", async (c) => {
    const body = formData(c);
    if (body.confirm !== "yes") return c.redirect("/admin/backups");
    try {
      const name = String(body.name ?? "");
      const undo = await broker.restore(me(), name);
      return c.redirect(restoredLink(name, undo.name), 303);
    } catch (err) {
      return fail(c, err);
    }
  });
}
