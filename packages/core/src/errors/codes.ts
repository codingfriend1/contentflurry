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
  "CF-AUTH001": {
    message: "{principal} is not allowed to {action}.",
    fix: "Ask the site owner for the `{permission}` permission, or use an account that has it.",
  },
  "CF-AUTH002": {
    message: "This link has expired or was already used.",
    fix: "Ask the site owner for a new link.",
  },
  "CF-AUTH003": {
    message: "{name} can't be given that role: {reason}.",
    fix: "Choose admin, editor, author, contributor or viewer. The owner's role can't be changed here.",
  },
  "CF-AUTH004": {
    message: "This site can't send email yet.",
    fix: "The owner can set up outgoing email under Settings, Email, with the SMTP details from their email provider.",
  },
  "CF-AUTH005": {
    message: "You don't have a confirmed email address yet.",
    fix: "Add one on your account page first.",
  },
  "CF-AUTH006": {
    message: "Too many codes were sent in the last 15 minutes.",
    fix: "Wait a few minutes, then ask for a new code. Use the newest code you received.",
  },
  "CF-AUTH007": {
    message: "That code is wrong or has expired.",
    fix: "Check the newest email and type its 6 digits, or ask for a new code. A code works once, for 10 minutes.",
  },
  "CF-AUTH008": {
    message: "{email} can't be used as your email address.",
    fix: "Check it for typos. Each person needs their own address.",
  },
  "CF-AUTH009": {
    message: "Some email settings are missing or wrong: {issues}.",
    fix: "Fill in the server, port and sender address from your email provider's SMTP help page.",
  },
  "CF-AUTH010": {
    message: "Only people can have a display name.",
    fix: "Change names for Claude or plugins on their own pages.",
  },
  "CF-DOC001": {
    message: "No {what} with id {id} was found.",
    fix: "Check the id. It may have been moved to the trash.",
  },
  "CF-DOC002": {
    message: "The {type} has invalid fields: {issues}",
    fix: "Correct the fields listed above and save again.",
  },
  "CF-DOC003": {
    message:
      "This {type} changed since you opened it (you edited version {base}, the latest is {latest}).",
    fix: "Reload to see the latest version, then apply your changes again.",
  },
  "CF-DOC004": {
    message: "The address {path} is already used by another document.",
    fix: "Change the slug so the address is unique, then publish again.",
  },
  "CF-DOC005": {
    message: "There is no content type called `{type}`.",
    fix: "Use one of: {known}. New types go in contentflurry.config.ts.",
  },
  "CF-DOC006": {
    message:
      "This document is used by {count} other document(s), so it can't be moved to the trash.",
    fix: "Remove it from the documents listed in Where used, then try again.",
  },
  "CF-DOC007": {
    message: "There are no unpublished changes to {action}.",
    fix: "Edit the document first.",
  },
  "CF-DOC008": {
    message: "{when} isn't a time in the future.",
    fix: "Pick a date and time that hasn't passed yet, or publish now instead.",
  },
  "CF-DOC009": {
    message: "The text in `{field}` didn't arrive intact.",
    fix: "Reload the page and try again, or switch to editing as Markdown.",
  },
  "CF-QRY001": {
    message: "The field `{field}` on {type} can't be filtered or sorted because it isn't indexed.",
    fix: "Add `indexed: true` to the field in contentflurry.config.ts.",
  },
  "CF-MED001": {
    message: "{filename} is not a supported image.",
    fix: "Use a JPEG, PNG, GIF, WebP or AVIF file. SVG isn't accepted because it can carry scripts.",
  },
  "CF-MED002": {
    message: "{filename} is {size} MB, over the {max} MB limit.",
    fix: "Resize or compress the image, then add it again.",
  },
  "CF-RED001": {
    message: "A redirect from {from} to {to} can't be saved: {reason}.",
    fix: "Use paths on this site that start with a single /, and don't redirect a path to itself.",
  },
  "CF-IMP001": {
    message: "{url} can't be imported: {reason}.",
    fix: "Use the public address of the WordPress site, like https://example.com.",
  },
  "CF-IMP002": {
    message: "{url} didn't answer like a WordPress site: {reason}.",
    fix: "Check that the site is online and that its REST API at /wp-json/ isn't turned off by a security plugin.",
  },
  "CF-IMP003": {
    message: "{url} is larger than the {max} MB the importer accepts.",
    fix: "Skip this file, or make it smaller on the old site and run the import again.",
  },
  "CF-PLG001": {
    message: "The plugin in {dir} can't be loaded: {reason}",
    fix: "Fix the plugin's manifest (its `definePlugin({...})` call), or remove it from `plugins` in contentflurry.config.ts.",
  },
  "CF-PLG002": {
    message: "Plugin “{name}” isn't running: {reason}",
    fix: "Open Plugins in the admin to approve or re-enable it.",
  },
  "CF-PLG003": {
    message: "“{path}” can't be part of a plugin.",
    fix: "Use .ts or .js files in the plugin folder or its subfolders, starting from plugin.ts.",
  },
  "CF-PLG004": {
    message: "The plugin is too large: {detail}.",
    fix: "Keep a plugin under {files} files and {bytes} bytes of source.",
  },
  "CF-THM001": {
    message: "“{path}” can't be part of a theme.",
    fix: "Use .tsx, .ts, .jsx or .js files in the theme folder or its subfolders, plus one styles.css.",
  },
  "CF-THM002": {
    message: "The theme is too large: {detail}.",
    fix: "Keep a theme under {files} files and {bytes} bytes of source.",
  },
  "CF-THM003": {
    message: "The proposed theme doesn't work: {reason}",
    fix: "Fix the problem and propose it again. Nothing was changed on the site.",
  },
} as const satisfies Record<string, { message: string; fix: string }>;

export type ErrorCode = keyof typeof errorCodes;
