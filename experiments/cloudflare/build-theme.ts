// Compiles a theme and the vendor modules (Preact) ahead of time, because a Worker has no
// filesystem to read them from at request time. Run with Node before `wrangler dev` or deploy.
import { copyFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadTheme } from "../../packages/render/src/renderer.ts";
import { vendorModules } from "../../packages/render/src/vendor.ts";

const themeDir = fileURLToPath(new URL("../../themes/starter", import.meta.url));
const theme = loadTheme(themeDir);
writeFileSync(
  new URL("./src/theme.json", import.meta.url),
  JSON.stringify({ modules: theme.modules, css: theme.css, vendor: vendorModules() }),
);
console.log(`Wrote src/theme.json (${Object.keys(theme.modules).length} theme modules)`);

// Workers import WebAssembly by a .wasm path; copy QuickJS's next to the worker.
const require = createRequire(import.meta.url);
copyFileSync(
  require.resolve("@jitl/quickjs-wasmfile-release-sync/wasm"),
  new URL("./src/quickjs.wasm", import.meta.url),
);
