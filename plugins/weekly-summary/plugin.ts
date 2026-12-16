import {
  definePlugin,
  type PluginDoc,
  type ScheduledRun,
  setting,
} from "@contentflurry/plugin-sdk";

// Emails the owner once a week. It shows how to do something on a schedule.

const day = 86_400_000;
const before = (at: string, days: number) => new Date(Date.parse(at) - days * day).toISOString();

export default definePlugin({
  name: "weekly-summary",
  version: "1.0.0",
  description:
    "Emails you every Monday morning: the posts that went live last week, and older ones worth another look.",
  permissions: ["content:read:post", "email:send"],
  settings: {
    old: setting.boolean({
      label: "Remind me of posts that turned a year old",
      help: "They may need an update, or be worth sharing again.",
      default: true,
    }),
  },
  // In the time zone of the site.
  schedules: { monday: { every: "week", on: "monday", at: "08:00", run: "summarize" } },
  handlers: {
    // `at` stays the same when a run is tried again, so the week does too.
    summarize: ({ at }: ScheduledRun, ctx) => {
      const posts = ctx.query("post", {
        orderBy: ["publishedAt", "desc"],
        limit: 500,
        fields: ["title", "publishedAt"],
      });
      const between = (from: string, to: string) =>
        posts.filter(({ data }) => {
          const published = String(data.publishedAt ?? "");
          return published >= from && published < to;
        });
      const list = (heading: string, some: PluginDoc[]) =>
        some.length
          ? [
              [
                heading,
                ...some.map((p) => `- ${p.data.title}\n  ${ctx.siteUrl ?? ""}${p.url ?? ""}`),
              ],
            ]
          : [];
      const parts = [
        ...list("Went live last week", between(before(at, 7), at)),
        ...(ctx.settings.old
          ? list("A year old, worth another look", between(before(at, 372), before(at, 365)))
          : []),
      ];
      // A week with nothing to say needs no email.
      if (parts.length)
        ctx.emailOwner("Your week", parts.map((lines) => lines.join("\n")).join("\n\n"));
    },
  },
});
