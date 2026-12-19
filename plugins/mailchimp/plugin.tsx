import {
  definePlugin,
  f,
  type PluginContext,
  type ServiceAnswer,
  type,
} from "@contentflurry/plugin-sdk";

// Signs people up to the owner's Mailchimp audience, and makes an email there for each new post. The
// list is only in Mailchimp: this plugin keeps no addresses, and can't see the site's own subscribers.

const looksLikeEmail = (s: string) =>
  s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);

const escaped = (text: unknown) =>
  String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** What the owner can do about Mailchimp's answer. Mailchimp's own words may hold an address. */
function check(answer: ServiceAnswer, doing: string): ServiceAnswer {
  if (answer.ok) return answer;
  const { status } = answer;
  if (status === 401 || status === 403)
    throw new Error("Mailchimp refused the API key. Add a new one in this plugin's settings.");
  if (status === 404)
    throw new Error(
      "Mailchimp has no audience with this ID. Check the Audience ID in this plugin's settings.",
    );
  throw new Error(`Mailchimp answered ${status} to ${doing}.`);
}

const audience = (ctx: PluginContext<{ audience: string }>) => {
  const id = ctx.options.audience.trim();
  if (!id) throw new Error("Fill in the Audience ID in this plugin's settings.");
  return `/3.0/lists/${encodeURIComponent(id)}`;
};

export default definePlugin({
  name: "mailchimp",
  version: "1.0.0",
  description:
    "Adds a signup form for your Mailchimp audience, and makes an email in Mailchimp for each new post.",
  permissions: ["content:read:posts"],
  services: {
    mailchimp: {
      host: "api.mailchimp.com",
      why: "add people who sign up to your audience, and email them about new posts",
      key: { label: "API key", url: "https://admin.mailchimp.com/account/api/" },
    },
  },
  types: {
    // So a post never has a second email, even when it goes live again or Mailchimp answered late.
    mailchimp_email: type.collection({
      title: "title",
      fields: {
        title: f.text({ required: true, label: "Post" }),
        post: f.text({ required: true, indexed: true, label: "Post's ID" }),
        campaign: f.text({ required: true, label: "Campaign in Mailchimp" }),
      },
    }),
  },
  settings: {
    audience: f.text({
      label: "Audience ID",
      help: "In Mailchimp, open Audience, then More options, then Audience settings.",
      maxLength: 40,
    }),
    posts: f.choice(
      {
        draft: "Make a draft in Mailchimp, for me to check and send",
        send: "Send an email right away",
        nothing: "Do nothing",
      },
      { label: "When a post goes live", default: "draft", required: true },
    ),
    heading: f.text({ label: "Heading of the form", default: "Get new posts by email" }),
    intro: f.text({
      label: "Text under the heading",
      default: "Leave your address, and we'll write when there's something new to read.",
      maxLength: 500,
      multiline: true,
    }),
    button: f.text({ label: "Button", default: "Subscribe", maxLength: 40, required: true }),
    note: f.text({
      label: "Small text under the form",
      default: "We use Mailchimp to send these emails. Every one has a link to stop them.",
      maxLength: 500,
      multiline: true,
    }),
  },
  widgets: {
    form: {
      label: "Signup form",
      areas: ["footer", "*"],
      // Nobody can sign up before there's an audience to sign up to.
      render: ({ options, actions }) =>
        options.audience.trim() && (
          <section class="cf-newsletter" aria-label="Subscribe">
            <div class="cf-newsletter-inner">
              {options.heading && <h2>{options.heading}</h2>}
              {options.intro && <p>{options.intro}</p>}
              <form action={actions.subscribe} method="post">
                <label for="cf-mailchimp-email" class="cf-visually-hidden">
                  Email address
                </label>
                <input
                  id="cf-mailchimp-email"
                  type="email"
                  name="email"
                  placeholder="Email address"
                  autocomplete="email"
                  required
                  maxlength={254}
                />
                {/* Left empty by people; bots fill every field. */}
                {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: it's out of sight, and Tab goes past it */}
                <input
                  type="text"
                  name="website"
                  class="cf-hp"
                  tabindex={-1}
                  autocomplete="off"
                  aria-hidden="true"
                />
                <button type="submit">{options.button}</button>
              </form>
              {options.note && (
                <p>
                  <small>{options.note}</small>
                </p>
              )}
            </div>
          </section>
        ),
    },
  },
  actions: {
    subscribe: async (ctx) => {
      const form = ctx.req.form();
      // The same for everyone, so nobody can find out who is on the list.
      const thanks = {
        message:
          "Almost done. Open the email we just sent you and confirm your address. If you're on the list already, you won't get one.",
      };
      if (form.website) return thanks;
      const email = String(form.email ?? "").trim();
      if (!looksLikeEmail(email))
        return {
          message: "That doesn't look like an email address. Please check it and try again.",
        };
      // "pending" has Mailchimp ask them to confirm, so nobody can sign up someone else.
      const answer = await ctx.services.fetch("mailchimp", `${audience(ctx)}/members`, {
        method: "POST",
        body: { email_address: email, status: "pending" },
      });
      // It won't take this address: it's on the list, has unsubscribed, or doesn't exist.
      if (answer.status !== 400) check(answer, "a new signup");
      return thanks;
    },
  },
  events: {
    // Events wait in a queue, and one that fails is tried again later.
    "posts.published": async (ctx) => {
      if (ctx.options.posts === "nothing") return;
      const post = ctx.doc;
      // It has no title when it was taken down in the meantime, or isn't for everyone.
      if (!post?.title || !post.url) return;
      // An old post that was brought over isn't news.
      const written = Date.parse(String(post.publishedAt ?? ctx.now));
      if (Date.parse(ctx.now) - written > 24 * 60 * 60 * 1000) return;
      if (!ctx.siteUrl)
        throw new Error("Your site has no address yet, so an email can't link to it.");

      const title = String(post.title);
      const link = `${ctx.siteUrl}${post.url}?utm_medium=email&utm_source=mailchimp`;
      const known = await ctx.content.mailchimp_email.get({ query: { post: post.id } });
      let campaign = String(known?.campaign ?? "");
      if (!campaign) {
        const sender = check(
          await ctx.services.fetch("mailchimp", `${audience(ctx)}?fields=campaign_defaults`),
          "a question about your audience",
        ).json().campaign_defaults;
        if (!sender?.from_email)
          throw new Error(
            "Your audience in Mailchimp has no sender yet. Fill in the default From name and address there, under Audience settings.",
          );
        const made = await ctx.services.fetch("mailchimp", "/3.0/campaigns", {
          method: "POST",
          body: {
            type: "regular",
            recipients: { list_id: ctx.options.audience.trim() },
            settings: {
              title,
              subject_line: title.slice(0, 150),
              preview_text: String(post.excerpt ?? "").slice(0, 150),
              from_name: sender.from_name,
              reply_to: sender.from_email,
            },
          },
        });
        campaign = check(made, "a new email").json().id;
        await ctx.content.mailchimp_email.create({ title, post: post.id, campaign });
      }

      const at = `/3.0/campaigns/${encodeURIComponent(campaign)}`;
      // Only one that hasn't gone out can still change.
      const now = await ctx.services.fetch("mailchimp", `${at}?fields=status`);
      // The owner deleted it there, so they don't want it.
      if (now.status === 404) return;
      if (check(now, "a question about an email").json().status !== "save") return;
      check(
        await ctx.services.fetch("mailchimp", `${at}/content`, {
          method: "PUT",
          body: { html: letter(title, post.excerpt, link) },
        }),
        "the words of an email",
      );
      if (ctx.options.posts !== "send") return;
      const sent = await ctx.services.fetch("mailchimp", `${at}/actions/send`, { method: "POST" });
      if (sent.status === 400)
        throw new Error("Mailchimp won't send the email yet. Open it there to see what's missing.");
      check(sent, "sending an email");
    },
  },
});

// Mailchimp fills in what's between *| and |*: the audience's postal address, and each person's own
// link to stop.
const letter = (title: string, excerpt: unknown, link: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaped(title)}</title></head>
<body style="margin:0;background:#f4f4f2"><div style="max-width:560px;margin:0 auto;padding:32px 24px;background:#ffffff;color:#222222;font:16px/1.6 -apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<h1 style="font-size:26px;line-height:1.3;margin:0 0 16px">${escaped(title)}</h1>
${excerpt ? `<p style="margin:0 0 24px">${escaped(excerpt)}</p>` : ""}
<p style="margin:0 0 32px"><a href="${escaped(link)}" style="color:#222222;font-weight:bold">Read it on our site</a></p>
<p style="margin:0;font-size:13px;color:#666666">*|LIST:ADDRESSLINE|*<br><a href="*|UNSUB|*" style="color:#666666">Stop these emails</a></p>
</div></body></html>`;
