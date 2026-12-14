// Every error users can see is registered here, so messages and fixes stay reviewable in one place.
// Codes are CF-<area><number>. Never reuse a retired code.
export const errorCodes = {
  "CF-CFG001": {
    message: "No contentflurry.config.ts was found in {dir}.",
    fix: "Run the command from your site folder, or pass the folder path as an argument.",
  },
  "CF-CFG002": {
    message: "contentflurry.config.ts could not be loaded: {reason}",
    fix: "Check the file for syntax errors. It must use `export default defineConfig({...})`.",
  },
  "CF-CFG003": {
    message: "contentflurry.config.ts has invalid settings: {issues}",
    fix: "Correct the settings listed above. See docs/design/02-architecture.md#configuration.",
  },
  "CF-ENV001": {
    message: "Environment variable {name} is invalid: {reason}",
    fix: "Set {name} to a valid value or remove it to use the default.",
  },
  "CF-SYS001": {
    message: "Node.js {found} is too old. ContentFlurry needs {required} or newer.",
    fix: "Install Node.js 24 LTS, or run ContentFlurry from the Claude desktop app, which includes it.",
  },
  "CF-CLI001": {
    message: "Unknown command `{command}`.",
    fix: "Run `contentflurry help` to see the available commands.",
  },
} as const satisfies Record<string, { message: string; fix: string }>;

export type ErrorCode = keyof typeof errorCodes;
