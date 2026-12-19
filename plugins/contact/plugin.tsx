import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

// A contact form on the page whose address ends in /contact or /contact-us, or wherever someone
// puts it in the text of a page. Messages are stored on
// the site (contact_message), never sent anywhere else, and the owner is told about each one.

const looksLikeEmail = (s: string) =>
  s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);
const isContactPage = (path: string | null) => /\/contact(-us)?\/?$/.test(path ?? "");
const maxMessage = 2000;

export default definePlugin({
  name: "contact",
  version: "1.3.3",
  description:
    "Adds a contact form to your contact page, keeps the messages on your site and tells you about each one.",
  permissions: ["people:email:owner"],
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
    heading: f.text({ label: "Heading", default: "Send a message" }),
    intro: f.text({
      label: "Text under the heading",
      help: "For example, when people can expect an answer.",
      maxLength: 500,
      multiline: true,
    }),
    askName: f.boolean({ label: "Ask for a name", default: true }),
    button: f.text({
      label: "Button",
      default: "Send message",
      maxLength: 40,
      required: true,
    }),
    note: f.text({
      label: "Small text under the form",
      default: "Your address is only used to answer you.",
      maxLength: 500,
      multiline: true,
    }),
    thanks: f.text({
      label: "Message after someone writes",
      default: "Thanks! Your message is on its way. We'll answer by email.",
      required: true,
    }),
  },
  widgets: {
    // By itself it's only on the contact page, so the areas in articles would never show it. In the
    // text of any page, it's there because someone put it there.
    form: {
      areas: ["footer", "top", "content"],
      render: ({ path, widget, options, actions }) =>
        (widget.area === "content" || isContactPage(path)) && (
          <section class="cf-contact" aria-label="Contact form">
            <div class="cf-contact-inner">
              {options.heading && <h2>{options.heading}</h2>}
              {options.intro && <p>{options.intro}</p>}
              <form action={actions.send} method="post">
                {options.askName && (
                  <>
                    <label for="cf-contact-name">Your name (optional)</label>
                    <input
                      id="cf-contact-name"
                      type="text"
                      name="name"
                      autocomplete="name"
                      maxlength={100}
                    />
                  </>
                )}
                <label for="cf-contact-email">Your email address</label>
                <input
                  id="cf-contact-email"
                  type="email"
                  name="email"
                  autocomplete="email"
                  required
                  maxlength={254}
                />
                <label for="cf-contact-message">Your message</label>
                <textarea
                  id="cf-contact-message"
                  name="message"
                  rows={7}
                  required
                  maxlength={maxMessage}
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
    send: async ({ req, options, content, people }) => {
      const form = req.form();
      const thanks = { message: options.thanks };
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
      await content.contact_message.create({ email, ...(name ? { name } : {}), message });
      await people.staff.find({ query: { role: "owner" } }).email({
        subject: "New message",
        text: `From ${name ? `${name}, ` : ""}${email}\n\n${message}`,
      });
      return thanks;
    },
  },
});
