import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

// Only for tests: a plugin with a form on every page, a private list, and news for other plugins.

const looksLikeEmail = (s: string) =>
  s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);

export default definePlugin({
  name: "newsletter",
  version: "1.2.2",
  description:
    "Adds an email signup form to your pages, keeps the list on your site and tells you about each new subscriber.",
  permissions: ["people:email:owner"],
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
    heading: f.text({ label: "Heading", default: "Get new articles by email" }),
    intro: f.text({
      label: "Text under the heading",
      default: "Leave your address, and we'll write when there's something new to read.",
      maxLength: 500,
      multiline: true,
    }),
    button: f.text({ label: "Button", default: "Subscribe", maxLength: 40, required: true }),
    note: f.text({
      label: "Small text under the form",
      help: "A good place to say what you do with people's addresses.",
      default:
        "We only use your address to write to you, and you can ask to be taken off the list at any time.",
      maxLength: 500,
      multiline: true,
    }),
    thanks: f.text({
      label: "Message after someone signs up",
      default: "Thanks! You're subscribed.",
      required: true,
    }),
  },
  sends: {
    subscribed: {
      when: "someone signs up for your newsletter",
      data: { email: "their email address" },
    },
  },
  widgets: {
    form: {
      areas: ["footer", "*"],
      render: ({ options, actions }) => (
        <section class="cf-newsletter" aria-label="Newsletter">
          <div class="cf-newsletter-inner">
            {options.heading && <h2>{options.heading}</h2>}
            {options.intro && <p>{options.intro}</p>}
            <form action={actions.subscribe} method="post">
              <label for="cf-newsletter-email" class="cf-visually-hidden">
                Email address
              </label>
              <input
                id="cf-newsletter-email"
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
    subscribe: async ({ req, options, content, people, events }) => {
      const form = req.form();
      const thanks = { message: options.thanks };
      if (form.website) return thanks;
      const email = String(form.email ?? "")
        .trim()
        .toLowerCase();
      if (!looksLikeEmail(email))
        return {
          message: "That doesn't look like an email address. Please check it and try again.",
        };
      const list = content.newsletter_subscriber;
      if (!(await list.get({ query: { email } }))) {
        await list.create({ email, page: String(form.page ?? "").slice(0, 200) });
        await people.staff
          .find({ query: { role: "owner" } })
          .email({ subject: "New newsletter subscriber", text: `${email} subscribed.` });
        await events.send("subscribed", { email });
      }
      return thanks;
    },
  },
});
