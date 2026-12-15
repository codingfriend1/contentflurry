import {
  definePlugin,
  el,
  type FragmentRequest,
  f,
  type PluginContext,
  type RouteRequest,
  type,
} from "@contentflurry/plugin-sdk";

// A contact form on the page whose address ends in /contact or /contact-us. Messages are stored on
// the site (contact_message), never sent anywhere else, and the owner is told about each one.

const looksLikeEmail = (s: string) => /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(s);
const isContactPage = (path: string | null) => /\/contact(-us)?\/?$/.test(path ?? "");
const maxMessage = 2000;

export default definePlugin({
  name: "contact",
  version: "1.0.0",
  description:
    "Adds a contact form to your contact page, keeps the messages on your site and tells you about each one.",
  permissions: ["email:send"],
  types: {
    contact_message: type.collection({
      title: "email",
      fields: {
        email: f.email({ required: true, indexed: true, label: "Email" }),
        name: f.text({ label: "Name" }),
        message: f.text({ required: true, multiline: true, label: "Message" }),
      },
    }),
  },
  fragments: { footer: "form" },
  routes: { send: "send" },
  handlers: {
    form: (input: unknown) => {
      if (!isContactPage((input as FragmentRequest).path)) return "";
      return el(
        "section",
        { class: "cf-contact", "aria-label": "Contact form" },
        el(
          "div",
          { class: "cf-contact-inner" },
          el("h2", null, "Send a message"),
          el(
            "form",
            { action: "/_p/contact/send", method: "post" },
            el("label", { for: "cf-contact-name" }, "Your name (optional)"),
            el("input", {
              id: "cf-contact-name",
              type: "text",
              name: "name",
              autocomplete: "name",
              maxlength: 100,
            }),
            el("label", { for: "cf-contact-email" }, "Your email address"),
            el("input", {
              id: "cf-contact-email",
              type: "email",
              name: "email",
              autocomplete: "email",
              required: true,
              maxlength: 254,
            }),
            el("label", { for: "cf-contact-message" }, "Your message"),
            el("textarea", {
              id: "cf-contact-message",
              name: "message",
              rows: 7,
              required: true,
              maxlength: maxMessage,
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
            el("button", { type: "submit" }, "Send message"),
          ),
          el("p", null, el("small", null, "Your address is only used to answer you.")),
        ),
      );
    },
    send: (input: unknown, ctx: PluginContext) => {
      const { form } = input as RouteRequest;
      const thanks = { message: "Thanks! Your message is on its way. We'll answer by email." };
      if (form.website) return thanks;
      const email = String(form.email ?? "").trim();
      const name = String(form.name ?? "")
        .trim()
        .slice(0, 100);
      const message = String(form.message ?? "").trim();
      if (!looksLikeEmail(email))
        return {
          message:
            "That doesn't look like an email address, so your message wasn't sent. Please go back and check it.",
        };
      if (!message)
        return {
          message: "Your message was empty, so it wasn't sent. Please go back and write it.",
        };
      ctx.create("contact_message", { email, ...(name ? { name } : {}), message });
      ctx.emailOwner("New message", `From ${name ? `${name}, ` : ""}${email}\n\n${message}`);
      return thanks;
    },
  },
});
