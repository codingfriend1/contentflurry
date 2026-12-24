import type { ErrorCodes } from "@contentflurry/errors";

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
    fix: "Correct the settings listed above, then run the command again.",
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
  "CF-CLI002": {
    message: "`{url}` isn't a web address the site can be exported for.",
    fix: "Give a full http or https address, such as `https://example.com`.",
  },
  "CF-CLI003": {
    message: "The questions ended before they were all answered.",
    fix: "Run `contentflurry deploy` in a terminal and answer each question, or pipe one answer per line.",
  },
  "CF-CLI004": {
    message: "“{name}” can't be a plugin's name.",
    fix: "Start with a letter and use up to 40 lowercase letters, digits and dashes, such as `contentflurry new plugin guestbook`.",
  },
  "CF-CLI005": {
    message: "{dir} already exists, so nothing was changed.",
    fix: "Pick another name, or change what's there.",
  },
  "CF-CLI006": {
    message: "There's no plugin in {dir}.",
    fix: "Check the name, or make it with `contentflurry new plugin {name}`.",
  },
  "CF-CLI007": {
    message: "{dir} has files in it that aren't from an export, so nothing was changed.",
    fix: "An export replaces everything in its folder. Choose a new or empty one, such as `--out ./dist`.",
  },
  "CF-CLI008": {
    message:
      "{dir} has a site in it, but not its secret, so a sign-in link from here wouldn't work.",
    fix: "Run it with the same CONTENTFLURRY_SECRET the site runs with, such as from your host's terminal where it's set.",
  },
  "CF-AUTH005": {
    status: 422,
    message: "{name}'s data can't be erased yet: {reason}.",
    fix: "Sort that out, then erase again. Nothing was deleted.",
  },
  "CF-AUTH004": {
    message: "The role “{name}” can't be saved: {reason}.",
    fix: "Correct it and save again. People, settings, backups and activity are only for the Owner and Manager roles.",
  },
  "CF-AUTH001": {
    status: 403,
    message: "{principal} is not allowed to {action}.",
    fix: "Ask whoever runs the site for a role that opens it (`{permission}`), or use an account that has one.",
  },
  "CF-AUTH007": {
    status: 403,
    message: "{principal} can't {action}: {reason}.",
    fix: "Undo that part and try again, or ask the site owner to change your role.",
  },
  "CF-AUTH010": {
    status: 422,
    message: "The team “{name}” can't be saved: {reason}.",
    fix: "Change that part of the team and save it again.",
  },
  "CF-AUTH011": {
    status: 403,
    message: "{principal} can't {action}: {reason}.",
    fix: "Tell the person you're working for, and don't look for another way to do it. The owner or a manager can give Claude another role in the admin, under Staff and then Claude.",
  },
  "CF-AUTH012": {
    status: 403,
    message: "{name} can't sign in: {reason}.",
    fix: "Ask the site owner or a manager to open the account again on the Staff page.",
  },
  "CF-AUTH013": {
    status: 409,
    message: "Someone else here already signs in with that address.",
    fix: "Use another address, or stop using it on the other account first.",
  },
  "CF-AUTH008": {
    status: 403,
    message: "To {action}, first confirm it's you.",
    fix: "Use your passkey, or sign in again with a new link, then try again within five minutes.",
  },
  "CF-AUTH009": {
    status: 403,
    message:
      "{principal} can't {action}: this site asks for a passkey first, so a person has to do it.",
    fix: "Leave it as a draft and ask someone with the right role to finish it in the admin.",
  },
  "CF-API001": {
    status: 422,
    message: "The key “{name}” can't be made: {reason}.",
    fix: "Correct it and try again on the Outside tools page.",
  },
  "CF-API002": {
    status: 403,
    message: "The key “{principal}” can't {action}: {reason}.",
    fix: "Someone who manages the site can make a key that allows more, in the admin under Staff and then Outside tools.",
  },
  "CF-API003": {
    status: 401,
    message: "This request needs a key that works. The one sent is missing, unknown or has ended.",
    fix: "Send `Authorization: Bearer <key>`. The owner or a manager makes keys in the admin, under Staff and then Outside tools.",
  },
  "CF-API004": {
    status: 403,
    message: "Keys only work over a secure (https) address, so nobody on the way can copy them.",
    fix: "Use the site's https address. If it already is, set CONTENTFLURRY_PUBLIC_URL to that address on the server.",
  },
  "CF-API005": {
    status: 428,
    message: "Say which version you're changing, in an `If-Match` header.",
    fix: "Read the item with `?drafts=true` and send back its `ETag`. That way you can't overwrite someone else's change.",
  },
  "CF-API006": {
    message: "The request can't be read: {reason}.",
    fix: 'Send `Content-Type: application/json` and a JSON object such as `{"fields": {"title": "Hello"}}`.',
  },
  "CF-HOOK001": {
    status: 422,
    message: "The webhook “{name}” can't be saved: {reason}.",
    fix: "Correct it and try again.",
  },
  "CF-HOOK002": {
    status: 409,
    message:
      "The webhook “{name}” is stopped, because whoever set it up can't manage the site now.",
    fix: "Check its address, then save it yourself to start it again.",
  },
  "CF-MAIL001": {
    message: "Email can't be changed: {reason}.",
    fix: "Correct it and try again.",
  },
  "CF-MAIL002": {
    message: "Email isn't set up on this site.",
    fix: "Set it up under Settings → Email.",
  },
  "CF-MAIL003": {
    message: "That isn't one email address, so nothing was made or sent.",
    fix: "Go back and correct it, or leave it empty to send the link yourself.",
  },
  "CF-MAIL004": {
    status: 422,
    message: "That doesn't look like an email address.",
    fix: "It should be like name@example.com.",
  },
  "CF-MAIL005": {
    status: 409,
    message: "People can't sign in to this admin by email.",
    fix: "Use a passkey, or ask the owner to turn it on under Settings → Email.",
  },
  "CF-CDN001": {
    message: "Cloudflare can't be set up: {reason}.",
    fix: "Correct it and try again.",
  },
  "CF-BAK001": {
    message: "Backups off your server can't be set up: {reason}.",
    fix: "Correct it and try again.",
  },
  "CF-BAK002": {
    message: "That isn't the recovery key for this backup.",
    fix: "Copy the whole key again, from AGE-SECRET-KEY to the end. A backup opens only with the key you had when it was made.",
  },
  "CF-BAK003": {
    message: "Your backup storage didn't work: {reason}.",
    fix: "Check the settings under Site health → Backups and at your storage provider, then try again.",
  },
  "CF-BAK004": {
    message: "The site can't be recovered here: {reason}.",
    fix: "Make a new site folder with `npx create-contentflurry my-site --no-start` and recover into that.",
  },
  "CF-BAK005": {
    message:
      "This backup is damaged: part of its database is missing or changed. Nothing on your site was changed.",
    fix: "Choose another backup. If you keep backups off the server, the same one may be whole there: open Backups, then Restore from storage.",
  },
  "CF-AUTH014": {
    status: 422,
    message: "These people fields can't be saved: {reason}.",
    fix: "Change that and try again. Nothing was saved.",
  },
  "CF-AUTH015": {
    status: 403,
    message: "This change can't be asked for or approved: {reason}.",
    fix: "Ask again from Claude if it's still wanted. Each approval is for one change, within an hour.",
  },
  "CF-AUTH016": {
    status: 400,
    message: "The AI app can't connect: {reason}.",
    fix: "Connect it again from the app. If it keeps happening, the app may not support connecting this way yet.",
  },
  "CF-AUTH017": {
    status: 403,
    message: "Not allowed to {action}: {reason}.",
    fix: "Ask someone who runs the site to change your role, or try again within its limits.",
  },
  "CF-AUTH002": {
    status: 401,
    message: "This link has expired or was already used.",
    fix: "Ask the site owner for a new link.",
  },
  "CF-AUTH003": {
    status: 422,
    message: "{name}'s access can't be changed: {reason}.",
    fix: "Choose from the roles and teams on the Staff page. The owner's role can't be changed here.",
  },
  "CF-DOC001": {
    status: 404,
    message: "No {what} with id {id} was found.",
    fix: "Check the id. It may have been moved to the trash: look under Content, then Trash.",
  },
  "CF-DOC002": {
    status: 422,
    message: "The {type} can't be saved like this. {issues}",
    fix: "Correct the fields listed above and save again.",
  },
  "CF-DOC003": {
    status: 409,
    message:
      "This {type} changed since you opened it (you edited version {base}, the latest is {latest}).",
    fix: "Reload to see the latest version, then apply your changes again.",
  },
  "CF-DOC004": {
    status: 422,
    message: "The address {path} is already used by another document.",
    fix: "Choose another slug, then try again.",
  },
  "CF-DOC005": {
    status: 404,
    message: "There is no content type called `{type}`.",
    fix: "Use one of: {known}. New types go in contentflurry.config.ts.",
  },
  "CF-DOC006": {
    message:
      "This document is used by {count} other document(s), so it can't be moved to the trash.",
    fix: "Remove it from the documents listed in Where used, then try again.",
  },
  "CF-DOC007": {
    status: 409,
    message: "There are no unpublished changes to {action}.",
    fix: "Edit the document first.",
  },
  "CF-DOC008": {
    status: 422,
    message: "{when} isn't a time in the future.",
    fix: "Pick a date and time that hasn't passed yet, or publish now instead.",
  },
  "CF-DOC009": {
    message: "The text in `{field}` didn't arrive intact.",
    fix: "Reload the page and try again, or switch to editing as Markdown.",
  },
  "CF-DOC010": {
    message: "This isn't in the trash.",
    fix: "It may have been brought back or deleted already. Look under Content, then Trash.",
  },
  "CF-DOC011": {
    message: "The site already has a {type}, and it can have only one.",
    fix: "Move the one it has now to the trash first, then bring this one back.",
  },
  "CF-DOC012": {
    status: 409,
    message: "“{title}” can't be published yet. {reasons}",
    fix: "Fix that and publish it again. It's kept as a draft. Someone who manages the site chooses these rules, under Settings, then Before publishing.",
  },
  "CF-DOC013": {
    status: 422,
    message: "This rule can't be saved: {reason}.",
    fix: "Change that and save it again. Nothing on your site changed.",
  },
  "CF-DOC014": {
    message: "This field can't be saved: {reason}.",
    fix: "Change that and save it again. Nothing on your site changed.",
  },
  "CF-DOC015": {
    message: "This content type can't be changed: {reason}.",
    fix: "Change that and try again. Nothing on your site changed.",
  },
  "CF-DOC017": {
    status: 429,
    message: "You can add at most {most} {things} in {minutes} minutes.",
    fix: "Wait {wait}, then try again. What you wrote isn't saved, so keep a copy.",
  },
  "CF-DOC018": {
    message: "These can't be put in order: {reason}.",
    fix: "Give the ids of the items in the order you want, such as `content.posts.reorder([first.id, second.id])`.",
  },
  "CF-DOC019": {
    status: 409,
    message: "{things} are never published, so they have no {what}.",
    fix: "Change the item itself, or remove it. Removing one is for good.",
  },
  "CF-DOC016": {
    status: 404,
    message: "There is no content type called `{type}`. Did you mean `{near}`?",
    fix: "Correct the name. `contentflurry types` lets your editor check names while you type.",
  },
  "CF-QRY001": {
    message: "The field `{field}` on {type} can't be filtered or sorted because it isn't indexed.",
    fix: "Add `indexed: true` to the field in contentflurry.config.ts.",
  },
  "CF-QRY002": {
    message:
      "The field `{field}` on {type} can't be looked through, because it doesn't link to other content.",
    fix: "Give the value it should have instead.",
  },
  "CF-QRY003": {
    message: "A list can't be in order of `{most}`.",
    fix: "Use `views`, `visits`, `reads`, `likes`, or an event with its plugin's name, such as `reactions:hearts`.",
  },
  "CF-QRY004": {
    message: "The {type} list can't follow the order of `{field}` without knowing which one.",
    fix: "Say which, such as `query: { {field}: doc.id }`.",
  },
  "CF-QRY005": {
    message:
      "`{test}` doesn't work on the field `{field}` of {type}, or has nothing to compare with.",
    fix: "Use $gt, $gte, $lt, $lte, $ne, $in or $exists, with a value that fits. A field that holds several, or links to other content, takes $in, $ne and $exists.",
  },
  "CF-QRY006": {
    message: "Something asked of `content.{type}.{verb}` isn't right: {reason}.",
    fix: "“Work with content” in the plugin guide shows how to ask.",
  },
  "CF-QRY007": {
    message: "There's no field called `{field}` on {type}. {near}",
    fix: "Correct the name. `contentflurry types` lets your editor check names while you type.",
  },
  "CF-MEM001": {
    status: 422,
    message: "That code isn't right.",
    fix: "Check the latest email we sent you, and type the code again.",
  },
  "CF-MEM002": {
    status: 410,
    message: "That code or link has stopped working.",
    fix: "Ask for a new email. Each one works once, for a few minutes, and a code only in the browser that asked for it.",
  },
  "CF-MEM003": {
    status: 429,
    message: "Too many emails were asked for.",
    fix: "Please wait {wait}, then try again. The last one we sent may still work.",
  },
  "CF-MEM004": {
    status: 403,
    message: "This account can't be used to sign in.",
    fix: "Write to the site if you think that's a mistake.",
  },
  "CF-MEM005": {
    status: 409,
    message: "This request for help is no longer open.",
    fix: "Go to the sign-in page and ask for an email to see where things stand.",
  },
  "CF-MEM006": {
    status: 404,
    message: "This site doesn't have member accounts.",
    fix: "Someone who manages the site can turn them on under Audience.",
  },
  "CF-MEM007": {
    status: 401,
    message: "You're not signed in.",
    fix: "Sign in, then try again.",
  },
  "CF-MEM008": {
    status: 403,
    message: "Please confirm it's you first.",
    fix: "Use your passkey or a new code, then try again.",
  },
  "CF-MEM009": {
    status: 422,
    message: "That can't be done: {reason}.",
    fix: "Nothing was changed.",
  },
  "CF-SUB001": {
    status: 422,
    message: "That can't be done: {reason}.",
    fix: "Nothing was changed.",
  },
  "CF-COM001": {
    message: "That can't be done: {reason}.",
    fix: "Nothing was changed.",
  },
  "CF-COM002": {
    message: "Your comment can't be posted yet, because {reason}.",
    fix: "{wait}.",
  },
  "CF-MED001": {
    status: 415,
    message: "{filename} is not a supported image.",
    fix: "Use a JPEG, PNG, GIF, WebP or AVIF file. SVG isn't accepted because it can carry scripts.",
  },
  "CF-MED002": {
    status: 413,
    message: "{filename} is {size} MB, over the {max} MB limit.",
    fix: "Resize or compress the image, then add it again.",
  },
  "CF-MED003": {
    message: "{filename} is still used in {count} place(s), so it can't be deleted.",
    fix: "Replace it with another image, or remove it from those places. The image's own page does both.",
  },
  "CF-MED004": {
    message: "That image can't take this one's place.",
    fix: "Choose a different image, one that isn't in the trash.",
  },
  "CF-MED005": {
    message: "It's used inside old HTML in a way that can't be changed safely.",
    fix: "Open the page and change the HTML block by hand.",
  },
  "CF-MED006": {
    status: 403,
    message: "{filename} is on a live page, so changes to it would show there straight away.",
    fix: "Give the person what you suggest. They can change it under Images, or let you publish that kind of content.",
  },
  "CF-MED007": {
    status: 404,
    message: "There's no file {filename} at that address on this computer.",
    fix: "Give the full path, starting with / or ~/, or a drive letter on Windows. The person can also add it under Images.",
  },
  "CF-MED008": {
    message: "The part of the image that stays in view can't be there.",
    fix: "Give two numbers from 0 to 100: percent from the left, and percent from the top.",
  },
  "CF-MED009": {
    message: "The folder needs a name.",
    fix: "Type one, such as Food or Summer 2026.",
  },
  "CF-MED010": {
    message: "The tag needs a name.",
    fix: "Type one, such as Winter or Team.",
  },
  "CF-MED011": {
    message: "An image can have up to {most} tags.",
    fix: "Take some off first, or use a folder for what they have in common.",
  },
  "CF-VIEW001": {
    message: "The view needs a name.",
    fix: "Type one, such as My drafts.",
  },
  "CF-VIEW002": {
    message: "You have {most} saved views for this list, which is the most there can be.",
    fix: "Open one you don't use and choose Remove this view, then save again.",
  },
  "CF-READ001": {
    message: "That question about insights can't be answered: {reason}.",
    fix: "Ask with an id or a `query`, `from` and `to` as days like 2026-12-01, at most 400 days apart, and `by` as one of day, page, source, site, campaign, device, cameFrom, depthRange, timeRange or leftOut.",
  },
  "CF-RED001": {
    message: "A redirect from {from} to {to} can't be saved: {reason}.",
    fix: "Use paths on this site that start with a single /, and don't redirect a path to itself.",
  },
  "CF-RED002": {
    message: "Pages can't live under “{prefix}”: {reason}.",
    fix: "Choose something like articles or news, or leave it empty.",
  },
  "CF-RED003": {
    message: "Nothing was moved, because two pages would end up at {path}.",
    fix: "Change the address of one of them, or choose something else.",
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
  "CF-IMP004": {
    message: "{name} can't be imported: {reason}.",
    fix: "In your WordPress admin, open Tools → Export, choose All content and download the file. Then choose that file here.",
  },
  "CF-IMP005": {
    message: "{url} isn't answering, so its images can't be copied.",
    fix: "An export file only says where the images are. Put the old site online and try again, or choose not to copy its images.",
  },
  "CF-IMP006": {
    message: "What was read from the old site was kept for {minutes} minutes, and that has passed.",
    fix: "Nothing was copied. Start the import again.",
  },
  "CF-IMP007": {
    message: "“{address}” isn't a web address, so WordPress couldn't fetch your images from it.",
    fix: "Give the address visitors use for this site, such as https://example.com.",
  },
  // Themes and plugins alike. {what} is which of the two.
  "CF-EXT001": {
    message: "“{name}” isn't the name of an npm package.",
    fix: "Copy the name from the {what}'s page on npm, such as contentflurry-{what}-harbor.",
  },
  "CF-EXT002": {
    message: "npm couldn't give us “{name}”: {reason}.",
    fix: "Check the name, and that your server can open registry.npmjs.org, then try again. Nothing on your site changed.",
  },
  "CF-EXT003": {
    message: "“{name}” can't be used from npm: {reason}.",
    fix: "Tell the people who make it, or choose another {what}. Nothing on your site changed.",
  },
  "CF-EXT004": {
    message: "“{name}” isn't the version you were looking at any more.",
    fix: "Open it again to see the newest version, then decide. Nothing on your site changed.",
  },
  "CF-EXT005": {
    status: 404,
    message: "There's no {what} called “{name}” to use.",
    fix: "Pick one of those listed on the {page} page.",
  },
  "CF-EXT006": {
    status: 409,
    message: "There's no newer version of “{name}” to update to.",
    fix: "Open the {page} page to see what your site uses now.",
  },
  "CF-EXT007": {
    status: 409,
    message:
      "The new version of “{name}” and the changes made to it here touch the same places: {files}.",
    fix: "Ask Claude to combine them, or update without the changes. What you have now is kept either way.",
  },
  "CF-EXT008": {
    status: 413,
    message: "The {what} is too large: {detail}.",
    fix: "Keep a {what} under {files} files and {bytes} bytes of source.",
  },
  "CF-PLG001": {
    message: "The plugin in {dir} can't be loaded: {reason}",
    fix: "Fix that in the plugin's folder, or remove it from `plugins` in contentflurry.config.ts. `contentflurry plugin test` checks it again.",
  },
  "CF-PLG002": {
    status: 503,
    message: "Plugin “{name}” isn't running: {reason}",
    fix: "Open Plugins in the admin to approve or re-enable it.",
  },
  "CF-PLG003": {
    message: "“{path}” can't be part of a plugin.",
    fix: "Use .ts, .tsx or .js files in the plugin folder or its subfolders, starting from plugin.ts or plugin.tsx.",
  },
  "CF-PLG006": {
    message: "“{name}” can't be used here: {reason}.",
    fix: "Open Plugins to see what your site has. A content type with the same name has to be renamed in contentflurry.config.ts first.",
  },
  "CF-PLG009": {
    message: "“{name}” can't be removed here, because it's in your site's own folder.",
    fix: "Turn it off, or take it out of `plugins` in contentflurry.config.ts and restart the site.",
  },
  "CF-PLG014": {
    status: 409,
    message: "“{title}” isn't published yet, because there's a warning. {reasons}",
    fix: "Fix it, or publish it anyway. It's kept as a draft until then.",
  },
  "CF-PLG015": {
    message: "The plugin in {dir} can't be used: {other} is already called “{name}”.",
    fix: "Two plugins can't share a name, because the name decides whose data and events are whose. Change `name` in this one, or remove one of them.",
  },
  "CF-PLG016": {
    message: "“{name}” can't show at “{place}”.",
    fix: "Open Design → Plugin places and pick one of the places in its list. Nothing on your site changed.",
  },
  "CF-PLG018": {
    message: "A plugin's count can't be changed like that: {reason}",
    fix: "Change the plugin's code. Counts change by whole numbers, with names like “stock”.",
  },
  "CF-PLG019": {
    message: "A plugin can't keep that for a visitor: {reason}.",
    fix: "Change the plugin's code, or the its `remembers`.",
  },
  "CF-PLG020": {
    message: "A plugin can't send that email: {reason}.",
    fix: "Change the plugin's code. It emails one address at a time, that someone gave it.",
  },
  "CF-PLG021": {
    message: "“{name}” can't show once more: {reason}.",
    fix: "Change the options of one that's there, under Design → Plugin places, or take one away first.",
  },
  "CF-PLG022": {
    message: "The plugin can't store that: {reason}.",
    fix: "Change the plugin's code. Storage is for small things, such as when it last asked a service.",
  },
  "CF-THM001": {
    message: "“{path}” can't be part of a theme.",
    fix: "Use .tsx, .ts, .jsx or .js files in the theme folder or its subfolders, plus one styles.css and one theme.json.",
  },
  "CF-THM003": {
    message: "The proposed theme doesn't work: {reason}",
    fix: "Fix the problem and propose it again. Nothing was changed on the site.",
  },
  "CF-THM012": {
    message: "The theme's theme.json can't be read: {reason}",
    fix: "Look for a missing comma, quote or bracket there.",
  },
  "CF-THM013": {
    message: "No theme called “{name}” comes with ContentFlurry, so there's nothing to build on.",
    fix: 'Use one of these: {names}. In theme.json it goes after "extends".',
  },
  "CF-THM014": {
    message: "Your site's theme isn't a folder that builds on another theme.",
    fix: "Make one with `contentflurry new theme starter`, or with `editorial`.",
  },
  "CF-THM015": {
    message: "{name} has no file “{file}”.",
    fix: "Run `contentflurry theme copy` to see its files.",
  },
  "CF-THM016": {
    message: "Your theme doesn't work: {reason}",
    fix: "Fix that in your theme folder and save it.",
  },
  "CF-THM011": {
    message: "Your site uses “{name}” now, so it can't be removed.",
    fix: "Switch to another theme first, then remove this one.",
  },
  "CF-UPD001": {
    message:
      "This site's database was last used by a newer version of ContentFlurry, so this version can't open it safely.",
    fix: "In your site's folder, run `npm install --save-exact contentflurry@latest`, then start the site again.",
  },
  "CF-UPD002": {
    message:
      "The version of ContentFlurry that was installed from the admin can't be started: {reason}.",
    fix: "In your site's folder, run `npm install --save-exact contentflurry@latest`, delete the `versions` folder in your data folder, then start the site again.",
  },
  "CF-UPD003": {
    message: "The update can't start: {reason}.",
    fix: "Open Site health → Updates to see what your site runs now, then try again.",
  },
  "CF-UPD004": {
    message:
      "This site's database was made by a version of ContentFlurry before 0.32.0, and this version can't open it.",
    fix: "Run `npm install --save-exact contentflurry@0.32.0` in the site's folder and start the site once, which brings it up to date. Then update again. Nothing in it was changed.",
  },
} as const satisfies ErrorCodes;

export type ErrorCode = keyof typeof errorCodes;
