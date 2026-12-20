import { ContentFlurryError } from "@contentflurry/core";
import type { Drawing } from "./drawing.ts";
import type { Running } from "./running.ts";

/** The pages plugins add to the admin. */
export class AdminPages {
  private readonly host: Running;
  private readonly drawing: Drawing;

  constructor(host: Running, drawing: Drawing) {
    this.host = host;
    this.drawing = drawing;
  }

  /**
   * HTML for one of a plugin's admin pages. `query` is the page address's own, which the plugin uses
   * for choices such as a range of dates. Who may open it is the broker's to say, before this runs.
   */
  async draw(
    name: string,
    page: string,
    query: Record<string, string>,
  ): Promise<{ title: string; lede?: string | undefined; html: string }> {
    const plugin = this.host.installed.get(name);
    const it = plugin && Object.hasOwn(plugin.info.admin, page) ? plugin.info.admin[page] : null;
    if (!it)
      throw new ContentFlurryError("CF-PLG002", { name, reason: `it has no page "${page}"` });
    // `visitor`: what's typed in the address can't make it fail often enough to be turned off.
    const drawn = await this.host.call(
      name,
      it.run,
      { req: { query } },
      { still: true, visitor: true },
    );
    const html = this.drawing.html(
      name,
      drawn,
      new Set(),
      undefined,
      `/admin/plugins/${name}/pages/${page}`,
    );
    return { title: it.title, lede: it.lede, html };
  }
}
