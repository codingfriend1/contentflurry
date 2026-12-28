import { type Operation, trashDays } from "@contentflurry/core";
import { isCollection } from "@contentflurry/schema";
import { html } from "hono/html";
import { typeWords } from "./html.ts";
import type { Session } from "./tools.ts";

// The admin's areas, by task: each lists its pages, which also make its landing page.
interface Area {
  label: string;
  href: string;
  /** For the menu, when it isn't the label's own. */
  icon?: string;
  blurb?: string;
  /** Document types whose pages belong to this area without being listed in it. */
  types?: string[];
  pages: { label: string; href: string; blurb: string }[];
}
// For who runs the site. Other people see only the pages they can use; the broker refuses the rest anyway.
const adminOnly = new Set(["Plugins", "Staff", "Settings", "Site health"]);
const membersPage = {
  label: "Members",
  href: "/admin/members",
  blurb: "People with an account on your public site.",
};
const groupsPage = {
  label: "Groups",
  href: "/admin/groups",
  blurb: "Members who can open pages you keep for them, such as supporters.",
};
const subscribersPage = {
  label: "Subscribers",
  href: "/admin/subscribers",
  blurb: "People who get your new posts by email.",
};
const commentsPage = {
  label: "Comments",
  href: "/admin/comments",
  blurb: "What readers write under your pages.",
};
const imagesPage = {
  label: "Images",
  href: "/admin/media",
  blurb: "Upload images and describe them for readers who can't see them.",
};
const menusPage = {
  label: "Menus",
  href: "/admin/content/menus",
  blurb: "The links in your site's header and footer.",
};
const typesPage = {
  label: "Content types",
  href: "/admin/types",
  blurb: "What you can write here, and the fields each has.",
};
const fixesPage = {
  label: "Worth fixing",
  href: "/admin/fixes",
  blurb: "Live pages with links that go nowhere or pictures without a description.",
};
const themePage = {
  label: "Theme",
  href: "/admin/theme",
  blurb: "Customize your theme, or switch to another.",
};
const placesPage = {
  label: "Plugin places",
  href: "/admin/places",
  blurb: "Choose where on your pages each plugin shows.",
};
const trashPage = {
  label: "Trash",
  href: "/admin/trash",
  blurb: `Bring back what was deleted in the last ${trashDays} days.`,
};

/** The parts of the admin someone can use, for the menu at the side and the tabs of each part. */
export function adminAreas(admin: Session) {
  const { broker, signedIn, options, manages, me } = admin;
  const { plural } = typeWords(broker);

  // What people look after, wherever it comes from. A plugin's own is under Plugins.
  const contentTypes = () =>
    Object.entries(broker.types).filter(
      ([t, d]) => isCollection(d) && t !== "menus" && broker.managedBy(t) === "admin",
    );
  // The ones this person works with: a kind of content kept to chosen roles stays out of sight.
  const workTypes = () => contentTypes().filter(([t]) => opens("see", t));
  /** A removed plugin's data stays listed while there is some, so it can still be read and deleted. */
  const pluginDataShown = (type: string) => {
    const list = options.plugins?.find();
    if (!list || list.some(({ plugin }) => Object.hasOwn(plugin.info.types ?? {}, type)))
      return true;
    const p = signedIn.getStore();
    return Boolean(p && broker.may(p, "see", type) && broker.count(p, type, { drafts: true }));
  };
  // Members need email, which some sites (such as the demo's private copies) can't have.
  const seesMembers = () => {
    const p = signedIn.getStore();
    return Boolean(p && options.sendMail && broker.may(p, "see", "members"));
  };
  const seesGroups = () => {
    const p = signedIn.getStore();
    return Boolean(p && options.sendMail && broker.may(p, "see", "groups"));
  };
  // Off, it's only for who can turn it on. On, it's for whoever looks after them.
  const seesComments = () => {
    const p = signedIn.getStore();
    if (!p || !options.sendMail) return false;
    return broker.comments.settings()
      ? broker.comments.looksAfter(p)
      : broker.may(p, "write", "settings");
  };
  /** Whether this person's roles open some of it, or nobody is signed in yet. */
  const opens = (op: Operation, on: string) => {
    const p = signedIn.getStore();
    return !p || broker.may(p, op, on);
  };
  const pluginPages = (): Area[] =>
    (options.plugins?.find() ?? [])
      .filter(({ state, unapproved }) => state.status === "active" && !unapproved.length)
      .filter(({ plugin }) => {
        const p = signedIn.getStore();
        return !p || broker.plugins.mayOpenPages(p, plugin.info.name);
      })
      .flatMap(({ plugin }) =>
        Object.entries(plugin.info.admin ?? {}).map(([name, page]) => ({
          label: page.title,
          href: `/admin/plugins/${plugin.info.name}/pages/${name}`,
          icon: "Report",
          pages: [],
        })),
      );
  /** The kinds of people plugins keep. A plugin that's off has its page while there's someone on it. */
  const kindPages = () => {
    const p = signedIn.getStore();
    if (!p || !broker.may(p, "see", "members")) return [];
    const isOn = (name: string) => broker.pluginIsOn(name.split(":")[0] ?? "");
    return broker.users
      .kinds()
      .filter(({ name }) => isOn(name) || broker.users.count(p, name))
      .map(({ name, label }) => ({
        label,
        href: `/admin/people/${name}`,
        blurb: `Kept by the plugin ${name.split(":")[0]}.`,
      }));
  };
  const audience = (): Area[] => {
    const pages = [
      ...(seesMembers() ? [membersPage] : []),
      ...(options.sendMail && manages() ? [subscribersPage] : []),
      ...kindPages(),
      ...(seesGroups() ? [groupsPage] : []),
    ];
    const [first] = pages;
    const blurb = "Who your site is for: members, subscribers and other people plugins keep.";
    return first ? [{ label: "Audience", href: first.href, blurb, pages }] : [];
  };
  const deletes = () => Object.keys(broker.types).some((type) => opens("delete", type));
  const areas = (): Area[] =>
    manages()
      ? allAreas()
      : allAreas().filter((a) => !adminOnly.has(a.label) && (!a.blurb || a.pages.length));
  const allAreas = (): Area[] => [
    { label: "Home", href: "/admin", pages: [] },
    {
      label: "Content",
      href: "/admin/area/content",
      blurb: "Everything on your site, by kind.",
      pages: [
        ...workTypes().map(([t]) => ({
          label: plural(t),
          href: `/admin/content/${t}`,
          blurb: "",
        })),
        ...(opens("see", "images") ? [imagesPage] : []),
        ...(seesComments() ? [commentsPage] : []),
        ...(opens("see", "menus") ? [menusPage] : []),
        ...(manages() ? [typesPage] : []),
        ...(workTypes().length ? [fixesPage] : []),
        ...(deletes() ? [trashPage] : []),
      ],
    },
    ...pluginPages(),
    {
      label: "Design",
      href: "/admin/theme",
      blurb: "Your site's theme, its settings, and other themes to switch to.",
      types: ["design"],
      pages: [
        ...(opens("publish", "themes") ? [themePage] : []),
        ...(opens("publish", "themes") && options.plugins && options.site?.places
          ? [placesPage]
          : []),
      ],
    },
    {
      label: "Plugins",
      href: "/admin/plugins",
      pages: [
        {
          label: "Installed plugins",
          href: "/admin/plugins",
          blurb: "What each plugin may do, and its versions.",
        },
        ...Object.keys(broker.types)
          .filter((t) => broker.managedBy(t) === "plugin" && pluginDataShown(t))
          .map((t) => ({
            label: plural(t),
            href: `/admin/content/${t}`,
            blurb: "Kept by a plugin.",
          })),
      ],
    },
    // Everyone the site is for, apart from the team, so customers and staff are never in one list.
    ...audience(),
    {
      label: "Staff",
      href: "/admin/area/staff",
      blurb: "Who runs your site, and what each one can do.",
      pages: [
        {
          label: "Staff",
          href: "/admin/staff",
          blurb: "Invite someone, and see and change what each one can do.",
        },
        {
          label: "Teams",
          href: "/admin/teams",
          blurb: "Give several people the same roles at once.",
        },
        {
          label: "Roles",
          href: "/admin/roles",
          blurb: "What each role allows, and roles of your own.",
        },
        {
          label: "Claude",
          href: "/admin/claude",
          blurb: "What Claude can work with, and stopping it.",
        },
        {
          label: "Outside tools",
          href: "/admin/keys",
          blurb: "Let other apps work with your content, or tell them when something happens.",
        },
        ...(options.api
          ? [
              {
                label: "API",
                href: "/admin/api",
                blurb: "What another app can read and change here, and a way to try it.",
              },
            ]
          : []),
        {
          label: "Check access",
          href: "/admin/access",
          blurb: "See what a person, team or role can do with an item, and why.",
        },
        {
          label: "Access review",
          href: "/admin/review",
          blurb: "Check who still needs to get in, and who hasn't been here for a while.",
        },
      ],
    },
    {
      label: "Settings",
      href: "/admin/area/settings",
      blurb: "Your site's name, address and moving in from elsewhere.",
      pages: [
        {
          label: "Site",
          href: "/admin/singleton/branding",
          blurb: "Name, time zone, home page and how search engines see your site.",
        },
        ...(broker.may(me(), "create", "redirects") && broker.may(me(), "publish", "branding")
          ? [
              {
                label: "Addresses",
                href: "/admin/addresses",
                blurb: "Where posts, categories and tags live, like /blog or /articles.",
              },
            ]
          : []),
        ...(broker.rules.mayChange(me())
          ? [
              {
                label: "Before publishing",
                href: "/admin/rules",
                blurb: "What has to be right before anything goes live, like a cover picture.",
              },
            ]
          : []),
        ...(options.sendMail
          ? [
              {
                label: "Email",
                href: "/admin/email",
                blurb: "Send invites, and hear when something needs you.",
              },
            ]
          : []),
        {
          label: "Readers",
          href: "/admin/readers",
          blurb: "Count how often each page is read, without knowing who.",
        },
        ...(options.cdn && manages()
          ? [
              {
                label: "Cloudflare",
                href: "/admin/cdn",
                blurb: "Let it keep copies of your pages near your visitors.",
              },
            ]
          : []),
        {
          label: "Import from WordPress",
          href: "/admin/import",
          blurb: "Copy posts, pages and images from a WordPress site.",
        },
        {
          label: "Export to WordPress",
          href: "/admin/export",
          blurb: "Take your posts, pages and images to a WordPress site.",
        },
        {
          label: "Compare with old site",
          href: "/admin/compare",
          blurb: "Check imported pages against the originals.",
        },
      ],
    },
    {
      label: "Site health",
      href: "/admin/area/health",
      blurb: "What happened on your site, and keeping it safe.",
      pages: [
        {
          label: "Activity",
          href: "/admin/activity",
          blurb: "Everything people, Claude and plugins changed.",
        },
        ...(broker.errors.mayOpen(me())
          ? [
              {
                label: "Errors",
                href: "/admin/errors",
                blurb: "What went wrong on the server. Only you can see this.",
              },
            ]
          : []),
        {
          label: "Backups",
          href: "/admin/backups",
          blurb: "Daily copies of your site, and restoring one.",
        },
        ...(options.updates && manages()
          ? [
              {
                label: "Updates",
                href: "/admin/updates",
                blurb: "The version you run, and whether there's a newer one.",
              },
            ]
          : []),
        {
          label: "Privacy",
          href: "/admin/privacy",
          blurb: "What this site keeps about people, why, and for how long.",
        },
      ],
    },
  ];
  // Which area a page belongs to: the one whose pages (or landing page) it starts with.
  const areaOf = (at: string): Area | undefined => {
    const path = at.replace("/admin/webhooks", "/admin/keys");
    const list = areas();
    const doc = /^\/admin\/(?:edit|new|singleton|content)\/([^/?]+)/.exec(path);
    let type = doc?.[1];
    if (type && /^\/admin\/edit\//.test(path)) {
      try {
        type = broker.get(me(), type, { drafts: true }).type;
      } catch {
        type = undefined;
      }
    }
    if (type) {
      const hit = list.find(
        (a) =>
          a.types?.includes(type as string) ||
          a.pages.some(
            (p) => p.href === `/admin/content/${type}` || p.href === `/admin/singleton/${type}`,
          ),
      );
      if (hit) return hit;
    }
    return (
      list.find(
        (a) =>
          a.href !== "/admin" && (path === a.href || a.pages.some((p) => path.startsWith(p.href))),
      ) ?? (path === "/admin" ? list[0] : undefined)
    );
  };
  // Webhooks are set up from the Outside tools page, so they're shown as part of it.
  const subnav = (at: string) => {
    const path = at.replace("/admin/webhooks", "/admin/keys");
    const area = areaOf(path);
    if (!area || area.pages.length < 2) return "";
    return html`<div class="subnav" role="group" aria-label="${area.label}">
      ${area.pages.map(
        (p) =>
          html`<a href="${p.href}" ${path.startsWith(p.href) ? html`aria-current="page"` : ""}>${p.label}</a>`,
      )}
    </div>`;
  };

  return { areas, areaOf, subnav, seesMembers, contentTypes, workTypes };
}
