import { definePlugin, type PluginEvent, setting } from "@contentflurry/plugin-sdk";

// Adds people who sign up with the newsletter plugin to the owner's MailerLite list. It has no form
// and reads nothing on the site: the newsletter plugin tells it about each new address.
//
// To connect another email service, copy this folder and change `services` and `add`.

export default definePlugin({
  name: "mailerlite",
  version: "1.0.0",
  description: "Adds people who sign up for your newsletter to your MailerLite account.",
  services: {
    mailerlite: {
      host: "connect.mailerlite.com",
      why: "add new newsletter subscribers to your list",
      // The site adds the key to each request. This plugin never has it.
      key: {
        label: "MailerLite API token",
        url: "https://dashboard.mailerlite.com/integrations/api",
      },
    },
  },
  settings: {
    group: setting.text({
      label: "Group ID",
      help: "To put new people in a MailerLite group. The IDs are on the same page in MailerLite as your API token, under Groups. Leave it empty for no group.",
      maxLength: 30,
    }),
  },
  on: { "newsletter:subscribed": "add" },
  handlers: {
    // Events wait in a queue, so a visitor never waits for MailerLite. One that fails is tried again
    // later, and adding someone twice changes nothing there.
    add: async ({ data }: PluginEvent<{ email?: string }>, ctx) => {
      if (!data.email) return;
      const group = ctx.settings.group.trim();
      const answer = await ctx.fetch("mailerlite", "/api/subscribers", {
        method: "POST",
        headers: { Accept: "application/json" },
        // No status, so MailerLite asks people to confirm when the owner turned that on, and someone
        // who unsubscribed there before isn't signed up again.
        body: { email: data.email, ...(group ? { groups: [group] } : {}) },
      });
      if (answer.ok) return;
      // An error makes the site try again, and tell the owner if it keeps failing.
      if (answer.status === 401 || answer.status === 403)
        throw new Error(
          "MailerLite refused the API token. Add a new one in this plugin's settings.",
        );
      if (answer.status !== 422) throw new Error(`MailerLite answered ${answer.status}.`);
      const { errors = {} } = answer.json();
      if (group && Object.keys(errors).some((field) => field.startsWith("groups")))
        throw new Error(
          `MailerLite has no group ${group}. Check the Group ID in this plugin's settings.`,
        );
      // It won't take this address, such as one that unsubscribed. Trying again wouldn't help.
      ctx.log("MailerLite didn't take an address");
    },
  },
});
