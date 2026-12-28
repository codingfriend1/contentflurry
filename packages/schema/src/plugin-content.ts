import type { ContentType } from "@contentflurry/collections";

/** A kind of content a plugin brings. */
export interface PluginContentType extends Omit<ContentType, "single"> {
  /**
   * Where the owner finds it. `admin`, the default, puts it under Content, where people add and edit
   * it in a form made from its fields. `plugin` puts it under Plugins, to read, download and clear
   * out: the plugin fills it itself, such as with messages from a form. It says nothing about who may
   * see it, or whether it's published.
   */
  managedBy?: "admin" | "plugin";
}
