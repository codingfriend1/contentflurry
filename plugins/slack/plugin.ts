import { definePlugin, type SiteEvent, setting } from "@contentflurry/plugin-sdk";

// Posts in a Slack channel when a post goes live. It shows how to react to what happens on the site.
//
// To tell another tool, copy this folder and change `services` and `tell`.

// Slack reads these three as its own marks.
const plain = (text: unknown) =>
  String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

// What the owner can do about Slack's most likely answers.
const fixes: Record<string, string> = {
  invalid_auth: "Slack refused the token. Add a new one in this plugin's settings.",
  not_authed: "Slack refused the token. Add a new one in this plugin's settings.",
  token_expired: "The Slack token has expired. Add a new one in this plugin's settings.",
  token_revoked: "The Slack token was switched off. Add a new one in this plugin's settings.",
  missing_scope: "The Slack app isn't allowed to write. Give it the scope chat:write in Slack.",
  channel_not_found: "Slack can't find the channel. Check its ID in this plugin's settings.",
  not_in_channel: "The Slack app isn't in the channel. Invite it there, then try again.",
  is_archived: "The Slack channel is archived. Choose another in this plugin's settings.",
};

export default definePlugin({
  name: "slack",
  version: "1.0.0",
  description: "Posts in a Slack channel when a post goes live, with its title, summary and link.",
  // The event says which post it was. Reading it needs the owner's permission.
  permissions: ["content:read:post"],
  services: {
    slack: {
      host: "slack.com",
      why: "post a message in your channel",
      key: { label: "Bot token", url: "https://api.slack.com/apps" },
    },
  },
  settings: {
    channel: setting.text({
      label: "Channel ID",
      help: "Such as C0123456789. In Slack, open the channel and choose its name. The ID is at the bottom of the window.",
      maxLength: 80,
    }),
    words: setting.text({ label: "Words before the title", default: "New on our site:" }),
  },
  on: { "content.published:post": "tell" },
  handlers: {
    // Events wait in a queue, so publishing never waits for Slack. One that fails is tried again later.
    tell: async ({ data }: SiteEvent, ctx) => {
      const channel = ctx.settings.channel.trim();
      if (!channel) throw new Error("Choose a channel in this plugin's settings.");
      // Null when it was taken off the site again in the meantime.
      const post = ctx.get(data.id);
      if (!post) return;
      const title = plain(post.data.title);
      const link = ctx.siteUrl && post.url ? `<${ctx.siteUrl}${post.url}|${title}>` : title;
      const answer = await ctx.fetch("slack", "/api/chat.postMessage", {
        method: "POST",
        body: {
          channel,
          text: [`${plain(ctx.settings.words)} ${link}`.trim(), plain(post.data.excerpt)]
            .filter(Boolean)
            .join("\n"),
        },
      });
      if (!answer.ok) throw new Error(`Slack answered ${answer.status}.`);
      // Slack says what went wrong in the answer itself.
      const { ok, error } = answer.json();
      if (!ok) throw new Error(fixes[error] ?? `Slack answered “${error}”.`);
    },
  },
});
