import { check } from "@contentflurry/collections/validation";
import type { Approvable } from "./approvals.ts";
import type { NewOffsiteSettings, Offsite } from "./offsite.ts";
import { checkStorage } from "./storage-providers.ts";
import { type NewWebhook, type Webhooks, webhook, webhookEvents } from "./webhooks.ts";

const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * What an AI helper can ask a person to approve, by name. Anything new stays closed until it's added
 * here. Never anything that deletes, invites people, touches passkeys or the owner's account, shows the
 * recovery key, or restores a backup (D-250).
 */
export function approvableActions(subjects: {
  webhooks: Webhooks;
  offsite: Offsite;
}): Record<string, Approvable> {
  return {
    "webhooks.create": {
      table: "settings",
      problem: (input) => {
        const { problems } = check(webhook, input);
        return problems.length ? problems.map((p) => p.problem).join(" ") : null;
      },
      says: (input) => {
        const events = Array.isArray(input.events) ? input.events.map(String) : [];
        const when = events.map(
          (e) => (webhookEvents as Record<string, { label: string }>)[e]?.label.toLowerCase() ?? e,
        );
        return [
          `Add a webhook called “${text(input.name)}”.`,
          `It sends a message to ${text(input.url)} when ${when.join(", or when ")}.`,
        ];
      },
      make: (p, input) => void subjects.webhooks.create(p, input as unknown as NewWebhook),
    },
    "offsite.save": {
      table: "settings",
      secrets: ["secretKey"],
      problem: (input) => {
        const { problems } = checkStorage(input as unknown as NewOffsiteSettings);
        const wrong = Object.entries(problems).filter(([field]) => field !== "secretKey");
        return wrong.length ? wrong.map(([, why]) => why).join(" ") : null;
      },
      says: (input) => {
        const { settings } = checkStorage(input as unknown as NewOffsiteSettings);
        return [
          `Send a copy of your whole site every day to the bucket “${settings.bucket}” at ${settings.endpoint}, with the key ID ${settings.accessKey}.`,
          "You type the secret key here, so it never passes through the chat.",
        ];
      },
      make: (p, input, site) =>
        subjects.offsite.save(p, site.secret, input as unknown as NewOffsiteSettings, site.host),
    },
  };
}
