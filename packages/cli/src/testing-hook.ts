import { registerHooks } from "node:module";

// Loaded before a plugin's tests: they get the ContentFlurry that runs the site, which isn't the
// one in the site's folder after an update from the admin (D-099).
const here = new URL(
  `./testing${import.meta.url.endsWith(".js") ? ".js" : ".ts"}`,
  import.meta.url,
);
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "contentflurry/testing"
      ? { url: here.href, shortCircuit: true }
      : next(specifier, context),
});
