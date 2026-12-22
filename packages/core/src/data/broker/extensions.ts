import { NpmPackages } from "../extensions/npm.ts";
import { PluginCalls, PluginServices } from "../extensions/plugin-services.ts";
import { Plugins } from "../extensions/plugins.ts";
import { ExtensionVersions } from "../extensions/versions.ts";
import { Widgets } from "../extensions/widgets.ts";
import { Leaving } from "./leaving.ts";

/** Themes and plugins. */
export abstract class Extensions extends Leaving {
  /** The versions of the theme and the plugins. */
  readonly extensions = new ExtensionVersions({
    ...this.context(),
    notify: (event, about) => this.notify(event, about),
    changed: (tags) => this.emitTags(tags),
  });

  /** Themes and plugins on npm. */
  readonly npm = new NpmPackages({
    ...this.context(),
    clock: () => this.clock(),
    versions: this.extensions,
  });

  /** What the owner lets each plugin do. */
  readonly plugins = new Plugins({
    ...this.context(),
    versions: this.extensions,
    ownerMail: this.ownerMail,
    may: (p, verb, on) => this.may(p, verb, on),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
    roleExists: (id) => this.roles.exists(id),
  });

  /** The outside services plugins contact. */
  readonly pluginServices = new PluginServices(this.context());

  /** The requests plugins made. */
  readonly pluginCalls = new PluginCalls(this.context());

  /** Where the owner put plugins' widgets. */
  readonly widgets = new Widgets({
    ...this.context(),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    changed: (tags) => this.emitTags(tags),
  });
}
