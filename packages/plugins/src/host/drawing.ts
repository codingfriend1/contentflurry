import { fragmentToHtml } from "../fragment.ts";
import type { Given } from "../handler.ts";
import { type Calling, type Running, systemPrincipal } from "./running.ts";

/** Turns what a plugin draws into HTML. */
export class Drawing {
  private readonly host: Running;

  constructor(host: Running) {
    this.host = host;
  }

  /** What a plugin draws for a slot, as HTML. `tags` gets everything it depends on. */
  async fragment(
    name: string,
    handler: string,
    request: Given,
    tags: Set<string>,
    { from, ...who }: { from?: string } & Pick<Calling, "voter" | "member"> = {},
  ): Promise<string> {
    const drawn = await this.host.call(name, handler, request, { still: true, tags, ...who });
    return this.html(name, drawn, tags, from);
  }

  html(name: string, nodes: unknown, tags: Set<string>, from?: string, adminPage?: string): string {
    const picture = (id: string) => {
      tags.add(`media:${id}`);
      return this.host.broker.images.get(systemPrincipal, id);
    };
    const { parts } = this.host.status(name).plugin.interactive;
    return fragmentToHtml(nodes, {
      plugin: name,
      picture,
      from,
      parts,
      ...(adminPage ? { adminPage } : {}),
    });
  }
}
