import { definePlugin, el, f, type RouteRequest, setting, type } from "@contentflurry/plugin-sdk";

// Collects email signups from a form at the bottom of every page. Subscribers are stored on the
// site (newsletter_subscriber), and the owner is told about each one. Other plugins the owner adds can
// hear about new ones too, such as one that adds them to an email service.

const looksLikeEmail = (s: string) =>
  s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);

export default definePlugin({
  name: "newsletter",
  version: "1.2.1",
  description:
    "Adds an email signup form to your pages, keeps the list on your site and tells you about each new subscriber.",
  permissions: ["email:send"],
  types: {
    newsletter_subscriber: type.collection({
      title: "email",
      fields: {
        email: f.email({ required: true, indexed: true, label: "Email" }),
        page: f.text({ label: "Signed up on" }),
      },
    }),
  },
  settings: {
    heading: setting.text({ label: "Heading", default: "Get new articles by email" }),
    intro: setting.text({
      label: "Text under the heading",
      default: "Leave your address, and we'll write when there's something new to read.",
      maxLength: 500,
      multiline: true,
    }),
    button: setting.text({ label: "Button", default: "Subscribe", maxLength: 40, required: true }),
    note: setting.text({
      label: "Small text under the form",
      help: "A good place to say what you do with people's addresses.",
      default:
        "We only use your address to write to you, and you can ask to be taken off the list at any time.",
      maxLength: 500,
      multiline: true,
    }),
    thanks: setting.text({
      label: "Message after someone signs up",
      default: "Thanks! You're subscribed.",
      required: true,
    }),
  },
  fragments: { footer: "signupForm" },
  routes: { subscribe: "subscribe" },
  sends: {
    subscribed: {
      when: "someone signs up for your newsletter",
      data: { email: "their email address" },
    },
  },
  handlers: {
    signupForm: (_, { settings }) =>
      el(
        "section",
        { class: "cf-newsletter", "aria-label": "Newsletter" },
        el(
          "div",
          { class: "cf-newsletter-inner" },
          settings.heading && el("h2", null, settings.heading),
          settings.intro && el("p", null, settings.intro),
          el(
            "form",
            { action: "/_p/newsletter/subscribe", method: "post" },
            el(
              "label",
              { for: "cf-newsletter-email", class: "cf-visually-hidden" },
              "Email address",
            ),
            el("input", {
              id: "cf-newsletter-email",
              type: "email",
              name: "email",
              placeholder: "Email address",
              autocomplete: "email",
              required: true,
              maxlength: 254,
            }),
            // Left empty by people; bots fill every field.
            el("input", {
              type: "text",
              name: "website",
              class: "cf-hp",
              tabindex: -1,
              autocomplete: "off",
              "aria-hidden": "true",
            }),
            el("button", { type: "submit" }, settings.button),
          ),
          settings.note && el("p", null, el("small", null, settings.note)),
        ),
      ),
    subscribe: ({ form }: RouteRequest, ctx) => {
      const thanks = { message: ctx.settings.thanks };
      if (form.website) return thanks;
      const email = String(form.email ?? "")
        .trim()
        .toLowerCase();
      if (!looksLikeEmail(email))
        return {
          message: "That doesn't look like an email address. Please check it and try again.",
        };
      const known = ctx.query("newsletter_subscriber", {
        where: { email },
        drafts: true,
        limit: 1,
      });
      if (known.length === 0) {
        ctx.create("newsletter_subscriber", { email, page: String(form.page ?? "").slice(0, 200) });
        ctx.emailOwner("New newsletter subscriber", `${email} subscribed.`);
        ctx.send("subscribed", { email });
      }
      return thanks;
    },
  },
});
