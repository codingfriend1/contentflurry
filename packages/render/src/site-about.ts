import { type Broker, isPicture } from "@contentflurry/core";
import { sizedName } from "@contentflurry/images";
import { renderPrincipal } from "./viewers.ts";

/** What the site says about itself, outside its pages. */
export class SiteAbout {
  private readonly broker: Broker;

  constructor(broker: Broker) {
    this.broker = broker;
  }

  /** Its title and tagline, for feeds and emails. */
  words(): { title: string; description: string } {
    const said = this.said();
    return { title: String(said.title ?? ""), description: String(said.tagline ?? "") };
  }

  logo(): { url: string; alt: string } | null {
    return this.picture(this.said().logo);
  }

  /** The owner's browser icon, or null. */
  icon(): string | null {
    return this.picture(this.said().icon)?.url ?? null;
  }

  /** Whether the owner doesn't want it found by searching. */
  isHidden(): boolean {
    return this.said().hideFromSearch === true;
  }

  /** A picture small enough for an email. */
  picture(id: unknown): { url: string; alt: string } | null {
    if (typeof id !== "string") return null;
    const m = this.broker.images.get(renderPrincipal, id);
    if (!m || !isPicture(m)) return null;
    const width = m.widths.find((w) => w >= 900);
    return { url: width ? `/media/${m.id}/${sizedName(width)}` : m.url, alt: m.alt };
  }

  private said(): Record<string, unknown> {
    return this.broker.find(renderPrincipal, "branding", { limit: 1 })[0]?.data ?? {};
  }
}
