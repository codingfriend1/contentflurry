import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import type { PlacementRow } from "../broker/types.ts";
import type { BrokerHost } from "../members.ts";

interface WidgetHost extends BrokerHost {
  confirmBefore(
    p: Principal,
    steps: readonly (readonly [Operation, string])[],
    action: string,
  ): void;
  changed(tags: string[]): void;
}

/** Where the owner put the widgets plugins bring. */
export class Widgets {
  private readonly host: WidgetHost;

  constructor(host: WidgetHost) {
    this.host = host;
  }

  /** Where the owner put plugins' widgets. One that isn't here is where its plugin puts it. */
  find(): PlacementRow[] {
    return this.host.db.placedWidgets.oldest("position").all();
  }

  /** Put widgets somewhere, checked by the plugin host. It shows on the site straight away. */
  place(
    p: Principal,
    {
      put = [],
      remove,
    }: { put?: readonly PlacementRow[]; remove?: { plugin: string; id: string } },
    summary: string,
  ): void {
    this.host.allow(p, { can: "publish", table: "themes", to: "choose where plugins show" });
    this.host.confirmBefore(p, [["publish", "themes"]], "choose where plugins show");
    this.host.change(() => {
      for (const row of put) this.host.db.placedWidgets.put(row);
      if (remove) this.host.db.placedWidgets.find(remove).remove();
      this.host.audit(p, "plugin.places", "placed-widgets", summary);
    });
    this.host.changed(["plugins"]);
  }
}
