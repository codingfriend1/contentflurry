import {
  definePlugin,
  el,
  f,
  type PluginContext,
  type RouteRequest,
  type,
} from "@contentflurry/plugin-sdk";

// Collects email signups from a form at the bottom of every page. Subscribers are stored on the
// site (newsletter_subscriber), never sent anywhere else, and the owner is told about each one.

const looksLikeEmail = (s: string) => /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(s);

export default definePlugin({
  name: "newsletter",
  version: "1.0.0",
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
  fragments: { footer: "signupForm" },
  routes: { subscribe: "subscribe" },
  handlers: {
    signupForm: () =>
      el(
        "section",
        { class: "cf-newsletter", "aria-label": "Newsletter" },
        el(
          "div",
          { class: "cf-newsletter-inner" },
          el("h2", null, "Get new articles by email"),
          el("p", null, "Leave your address, and we'll write when there's something new to read."),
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
            el("button", { type: "submit" }, "Subscribe"),
          ),
          el(
            "p",
            null,
            el(
              "small",
              null,
              "Your address is never shared, and you can ask to be taken off the list at any time.",
            ),
          ),
        ),
      ),
    subscribe: (input: unknown, ctx: PluginContext) => {
      const { form } = input as RouteRequest;
      if (form.website) return { message: "Thanks!" };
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
        ctx.create("newsletter_subscriber", { email, page: String(form.page ?? "") });
        ctx.emailOwner("New newsletter subscriber", `${email} subscribed.`);
      }
      return { message: "Thanks! You're subscribed." };
    },
  },
});
