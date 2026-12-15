import {
  definePlugin,
  el,
  type FragmentRequest,
  f,
  type RouteRequest,
  setting,
  type,
} from "@contentflurry/plugin-sdk";

// A contact form on the page whose address ends in /contact or /contact-us, or wherever someone
// puts it in the text of a page. Messages are stored on
// the site (contact_message), never sent anywhere else, and the owner is told about each one.

const looksLikeEmail = (s: string) =>
  s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);
const isContactPage = (path: string | null) => /\/contact(-us)?\/?$/.test(path ?? "");
const maxMessage = 2000;

export default definePlugin({
  name: "contact",
  version: "1.3.1",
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
  settings: {
    heading: setting.text({ label: "Heading", default: "Send a message" }),
    intro: setting.text({
      label: "Text under the heading",
      help: "For example, when people can expect an answer.",
      maxLength: 500,
      multiline: true,
    }),
    askName: setting.boolean({ label: "Ask for a name", default: true }),
    button: setting.text({
      label: "Button",
      default: "Send message",
      maxLength: 40,
      required: true,
    }),
    note: setting.text({
      label: "Small text under the form",
      default: "Your address is only used to answer you.",
      maxLength: 500,
      multiline: true,
    }),
    thanks: setting.text({
      label: "Message after someone writes",
      default: "Thanks! Your message is on its way. We'll answer by email.",
      required: true,
    }),
  },
  // By itself it's only on the contact page, so the places in articles would never show it. In the
  // text of any page, it's there because someone put it there.
  fragments: { footer: { run: "form", places: ["top", "footer", "content"] } },
  routes: { send: "send" },
  handlers: {
    form: ({ path, slot }: FragmentRequest, { settings }) => {
      if (slot !== "content" && !isContactPage(path)) return "";
      return el(
        "section",
        { class: "cf-contact", "aria-label": "Contact form" },
        el(
          "div",
          { class: "cf-contact-inner" },
          settings.heading && el("h2", null, settings.heading),
          settings.intro && el("p", null, settings.intro),
          el(
            "form",
            { action: "/_p/contact/send", method: "post" },
            settings.askName && el("label", { for: "cf-contact-name" }, "Your name (optional)"),
            settings.askName &&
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
            el("button", { type: "submit" }, settings.button),
          ),
          settings.note && el("p", null, el("small", null, settings.note)),
        ),
      );
    },
    send: ({ form }: RouteRequest, ctx) => {
      const thanks = { message: ctx.settings.thanks };
      if (form.website) return thanks;
      const email = String(form.email ?? "").trim();
      const name = String(form.name ?? "")
        .trim()
        .slice(0, 100);
      const message = String(form.message ?? "")
        .replaceAll("\r\n", "\n")
        .trim();
      if (!looksLikeEmail(email))
        return {
          message:
            "That doesn't look like an email address, so your message wasn't sent. Please go back and check it.",
        };
      if (!message)
        return {
          message: "Your message was empty, so it wasn't sent. Please go back and write it.",
        };
      if (message.length > maxMessage)
        return {
          message: `Your message is longer than ${maxMessage} characters, so it wasn't sent. Please go back and make it shorter.`,
        };
      ctx.create("contact_message", { email, ...(name ? { name } : {}), message });
      ctx.emailOwner("New message", `From ${name ? `${name}, ` : ""}${email}\n\n${message}`);
      return thanks;
    },
  },
});
