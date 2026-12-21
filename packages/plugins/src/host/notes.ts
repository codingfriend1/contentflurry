import { type Note, unfinished } from "@contentflurry/render";
import { z } from "zod";
import type { Running } from "./running.ts";

/** What a plugin says about the text of a page. */
const foundNotes = z.object({
  notes: z
    .array(
      z.object({
        find: z.string().trim().min(2).max(200),
        text: z.string().min(1).max(5000),
        title: z.string().max(200).optional(),
        link: z
          .object({
            href: z
              .string()
              .max(2000)
              .regex(/^(https?:\/\/|\/(?!\/))/, "use a full link or a path"),
            text: z.string().min(1).max(100),
          })
          .optional(),
      }),
    )
    .max(500)
    .default([]),
  missing: z.array(z.string().min(1).max(200)).max(500).default([]),
});

/** The words in the text of a page that open a note. */
export class Notes {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /**
   * The words in the text of a page that open a note (D-179). A plugin gets only text it may read
   * anyway, which for a preview (`drafts`) means drafts too. What it lacks for a note it gets later,
   * apart from the page, and then the page is drawn again. A plugin that fails leaves its notes out,
   * and the page is drawn again next time.
   */
  async find(
    page: { id: string; type: string },
    texts: readonly string[],
    drafts = false,
  ): Promise<{ notes: Note[]; tags: string[] }> {
    const tags = new Set(["plugins"]);
    const notes: Note[] = [];
    for (const { info } of this.host.installed.values()) {
      if (!info.notes) continue;
      tags.add(`plugin:${info.name}`);
      if (!texts.length || !this.host.isActive(info.name)) continue;
      const principal = this.host.principalAbout(info.name, page.type);
      if (!this.host.broker.may(principal, drafts ? "see" : "read", page.type)) continue;
      try {
        this.host.broker.get(principal, page.id, { drafts });
      } catch {
        continue;
      }
      try {
        const said = await this.host.call(
          info.name,
          info.notes.run,
          { doc: page, texts },
          { still: true, tags },
        );
        const found = foundNotes.safeParse(said ?? {});
        if (!found.success) {
          const [issue] = found.error.issues;
          this.host.log?.warn("A plugin's notes can't be shown", {
            plugin: info.name,
            problem: `${issue?.path.join(".")}: ${issue?.message}`,
          });
          continue;
        }
        notes.push(...found.data.notes);
        if (info.notes.prepare)
          this.host.broker.pluginJobs.prepareNotes(principal, found.data.missing);
      } catch {
        // Already logged and counted by `call`.
        tags.add(unfinished);
      }
    }
    return { notes, tags: [...tags] };
  }
}
