import { keepMailDays, mailTopics } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime } from "../dates.ts";
import { listOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// Where to send, checked against each provider's own help in December 2026. The hints follow the menu.
const mailProviders = [
  {
    id: "gmail",
    name: "Gmail or Google Workspace",
    host: "smtp.gmail.com",
    port: 587,
    // Shown in groups of four, and pasted that way.
    spaced: true,
    hint: html`Google needs an <strong>app password</strong> here, not your usual one. Turn on 2-Step Verification, then <a href="https://myaccount.google.com/apppasswords" rel="noreferrer" target="_blank">make an app password</a> and paste it.`,
  },
  {
    id: "icloud",
    name: "iCloud Mail",
    host: "smtp.mail.me.com",
    port: 587,
    spaced: false,
    hint: html`Apple needs an <strong>app-specific password</strong> here, not your usual one. <a href="https://account.apple.com" rel="noreferrer" target="_blank">Make one on your Apple Account page</a>, under Sign-In and Security.`,
  },
  {
    id: "fastmail",
    name: "Fastmail",
    host: "smtp.fastmail.com",
    port: 465,
    spaced: false,
    hint: html`Fastmail needs an <strong>app password</strong> here, not your usual one. Make one in Fastmail's settings, under Privacy &amp; Security.`,
  },
  {
    id: "hostinger",
    name: "Hostinger Email",
    host: "smtp.hostinger.com",
    port: 465,
    spaced: false,
    hint: html`Use the mailbox's own password, not the one for your Hostinger account.`,
  },
];

/** The account this site sends email through. */
export function emailRoutes(app: Hono, admin: Admin): void {
  const { broker, me, hidden, siteTitle, options, siteName, originOf, page, button, fail, secret } =
    admin;

  const mailForm = (c: Context) => {
    const m = broker.mailSettings(me());
    const known = m && mailProviders.find((p) => p.host === m.host && p.port === m.port);
    const chosen = m ? (known?.id ?? "other") : "";
    const topics = m?.topics ?? (Object.keys(mailTopics) as string[]);
    return html`<form method="post" action="/admin/email" class="access-form hook-form mail-form">${hidden(c)}
      <div class="card"><h2>Your mail account</h2>
        <p class="muted">Use an address you already have. Your site signs in to it to send, the way a mail app does.</p>
        <label>Who is it with? <select name="provider" required>
          <option value="" ${chosen ? "" : "selected"} disabled>Choose one</option>
          ${mailProviders.map((p) => html`<option value="${p.id}" ${p.id === chosen ? "selected" : ""}>${p.name}</option>`)}
          <option value="other" ${chosen === "other" ? "selected" : ""}>Another provider</option></select></label>
        <div class="mail-other">
          <p class="muted">Look for “SMTP” in your provider's help. Services made for sending, such as Postmark or Amazon SES, work too. Outlook.com and Hotmail don't let other apps sign in with a password, so they can't be used here.</p>
          <label>Mail server <input name="host" maxlength="253" placeholder="smtp.example.com" autocomplete="off" spellcheck="false" value="${known ? "" : (m?.host ?? "")}" /></label>
          <label>Port <input name="port" type="number" min="1" max="65535" value="${known ? 465 : (m?.port ?? 465)}" aria-describedby="mail-port" /></label>
          <p class="muted" id="mail-port">465 or 587. The connection is always encrypted.</p>
          <label>User name, if it isn't your address <input name="username" maxlength="254" autocomplete="off" spellcheck="false" value="${!known && m && m.username !== m.fromAddress ? m.username : ""}" /></label>
        </div>
        <label>Email address <input name="from" type="email" required maxlength="254" autocomplete="off" placeholder="you@example.com" value="${m?.fromAddress ?? ""}" /></label>
        ${mailProviders.map((p) => html`<p class="mail-hint" data-for="${p.id}">${p.hint}</p>`)}
        <label>Password <input name="password" type="password" ${m ? "" : "required"} maxlength="1000" autocomplete="new-password" aria-describedby="mail-password" /></label>
        <p class="muted" id="mail-password">${m ? "Leave it empty to keep the one you saved. " : ""}It's stored locked, and never shown again.</p>
        <label>Name people see <input name="name" maxlength="100" value="${m ? m.fromName : siteTitle()}" /></label>
      </div>
      <div class="card"><h2>Messages for you</h2>
        <label>Where to send them <input name="to" type="email" maxlength="254" autocomplete="off" placeholder="The same address" value="${m && m.notifyTo !== m.fromAddress ? m.notifyTo : ""}" /></label>
        <fieldset class="checks described"><legend>Tell me when</legend>
          ${Object.entries(mailTopics).map(
            ([id, t]) =>
              html`<label class="check"><input type="checkbox" name="topic" value="${id}" ${topics.includes(id) ? "checked" : ""} /> <span><strong>${t.label}</strong> <span class="muted">${t.help}</span></span></label>`,
          )}
        </fieldset>
        <p class="muted">If a lot happens at once, you get one email about all of it.</p>
      </div>
      <div class="card"><h2>Signing in</h2>
        <fieldset class="checks described"><legend class="visually-hidden">Signing in</legend><label class="check"><input type="checkbox" name="signIn" value="on" ${m?.signIn ? "checked" : ""} /> <span><strong>Let people who run the site sign in by email</strong> <span class="muted">Each person can then add an address under Your account. Passkeys keep working, and are still asked for before anything sensitive.</span></span></label></fieldset>
        ${m?.signIn ? html`<p class="muted">Turning this off deletes the addresses people added.</p>` : ""}
      </div>
      <div class="actions"><button class="primary">Save and send a test</button><a class="button quiet" href="/admin/email">Cancel</a></div></form>`;
  };

  const testMail = (c: Context, to: string) =>
    options.sendMail?.({
      to,
      subject: `Email works on ${siteName(c)}`,
      paragraphs: [
        `This is a test from ${siteName(c)}. Your site can now email invites, and tell you when something needs you.`,
      ],
      link: { label: "Open your site's admin", url: `${originOf(c)}/admin` },
    });

  app.get("/admin/email", (c) => {
    if (!options.sendMail) return c.notFound();
    const m = broker.mailSettings(me());
    if (!m)
      return page(
        c,
        "Email",
        html`<div class="page-head"><div><h1>Email</h1>
            <p class="lede">Your site doesn't send email yet. Everything else works without it.</p></div></div>
            <section class="card"><h2>What it adds</h2>
              <ul><li>Invites and sign-in links can go straight to the person, instead of you copying the link.</li>
              <li>You hear when a draft is waiting, a plugin has a message, someone gets access, or something stops working.</li></ul>
              <p class="muted">It sends through a mail account you already have. ContentFlurry never sees your mail, and messages have no tracking. <a href="https://contentflurry.com/guides/email">Read the guide to email</a></p>
              <div class="actions"><a class="button primary" href="/admin/email/edit">Set up email</a></div></section>`,
      );
    const tested = c.req.query("tested") !== undefined;
    const topics = Object.entries(mailTopics).filter(([id]) => m.topics.some((t) => t === id));
    return page(
      c,
      "Email",
      html`<div class="page-head"><div><h1>Email ${m.problem ? html`<span class="badge low">Not working</span>` : ""}</h1>
          <p class="lede">Your site sends as ${m.fromName ? `${m.fromName}, ` : ""}${m.fromAddress}.</p></div>
          <form method="post" action="/admin/email/test">${hidden(c)}<button>Send a test</button></form></div>
        ${
          m.problem
            ? html`<section class="card error" role="alert"><h2>The last message didn't go out</h2><p>${m.problem}.</p>
                <p class="muted">What's waiting for you is tried again for ${keepMailDays} days.</p>
                <div class="actions"><a class="button primary" href="/admin/email/edit">Change the settings</a></div></section>`
            : tested
              ? html`<section class="card" role="status"><h2>We sent a test to ${m.notifyTo}</h2><p>Check that it arrived. If it isn't there in a few minutes, look in your spam folder, and mark it as not spam.</p></section>`
              : ""
        }
        <section class="card"><div class="card-head"><h2>How it's set up</h2><a class="button" href="/admin/email/edit">Change</a></div>
          <dl class="facts mail-facts"><dt>Mail server</dt><dd>${m.host}</dd>
            <dt>Last sent</dt><dd>${m.sentAt ? localTime(m.sentAt) : "Nothing yet"}</dd>
            <dt>Messages for you go to</dt><dd>${m.notifyTo}</dd>
            <dt>You hear when</dt><dd>${topics.length ? html`<ul>${topics.map(([, t]) => html`<li>${t.label}</li>`)}</ul>` : "Never. Nothing is ticked."}</dd>
            <dt>Signing in by email</dt><dd>${m.signIn ? html`On for people who add an address under <a href="/admin/account#email">Your account</a>` : "Off"}</dd></dl></section>
        <section class="card"><h2>Turn it off</h2>
          <p class="muted">Deletes the saved account and anything waiting to be sent. You can still copy invite links yourself.</p>
          <div class="actions">${button(c, "/admin/email/off", "Turn email off", "danger", "Turn email off? The saved mail account is deleted from your site.")}</div></section>`,
    );
  });

  // Confirming comes before the form. If it runs out while someone fills it in, `hold` keeps it.
  const editMail = (c: Context) => {
    if (!options.sendMail) return c.notFound();
    broker.mayChangeMail(me());
    const m = broker.mailSettings(me());
    return page(
      c,
      "Set up email",
      html`<p class="crumb"><a href="/admin/email">← Email</a></p>
          <div class="page-head"><div><h1>${m ? "Change email" : "Set up email"}</h1></div></div>
          ${mailForm(c)}`,
    );
  };
  app.get("/admin/email/edit", editMail);
  app.post("/admin/email/edit", editMail);

  app.post("/admin/email", async (c) => {
    if (!options.sendMail) return c.notFound();
    const body = formData(c);
    const text = (name: string) => (typeof body[name] === "string" ? (body[name] as string) : "");
    const known = mailProviders.find((p) => p.id === text("provider"));
    try {
      broker.saveMail(me(), secret, {
        host: known?.host ?? text("host"),
        port: known?.port ?? Number(text("port")),
        username: known ? "" : text("username"),
        password: known?.spaced ? text("password").replace(/\s+/g, "") : text("password"),
        fromAddress: text("from"),
        fromName: text("name"),
        notifyTo: text("to"),
        topics: listOf(body.topic),
        signIn: body.signIn === "on",
      });
      await testMail(c, broker.mailSettings(me())?.notifyTo ?? "");
      return c.redirect("/admin/email?tested", 303);
    } catch (err) {
      return fail(c, err, { hold: true });
    }
  });

  app.post("/admin/email/:action", async (c) => {
    if (!options.sendMail) return c.notFound();
    const m = broker.mailSettings(me());
    if (!m) return c.redirect("/admin/email", 303);
    if (c.req.param("action") === "off") {
      broker.removeMail(me());
      return c.redirect("/admin/email", 303);
    }
    if (c.req.param("action") !== "test") return c.notFound();
    await testMail(c, m.notifyTo);
    return c.redirect("/admin/email?tested", 303);
  });
}
