---
title: Build someone's site, for AI agents
section: Work with AI
order: 3
summary: How Claude or another coding agent builds a whole site for someone who doesn't code, and puts it on Hostinger.
---
You're an AI agent, and someone asked you for a website. This page is written for you. It has every step from an empty folder to a live site, and says where the rest is explained.

Each page of these docs is also plain Markdown: put `.md` after its address. Download the pages you need with `curl` and read all of them, since a summary leaves out the details that make code work. [llms.txt](https://contentflurry.com/llms.txt) lists every page, and [llms-full.txt](https://contentflurry.com/llms-full.txt) has all of them in one file.

## Who you're working for

They may never have used a terminal.

- **Do the technical work yourself.** Ask them only for what you can't do: signing in, paying, and choices about their site.
- **One question at a time**, in plain words. Say “your site's address”, not “domain configuration”.
- **Show, don't describe.** Open the site for them when there's something to see.
- **Ask first** before you put anything online, delete, overwrite, pay, or turn on access to their server.
- **Never ask for a password or card number.** Don't repeat keys, secrets or sign-in links to anything but where they're needed.
- **Say what's true.** If something didn't work, say so and what you'll try next.

## What ContentFlurry can do

Check here before you build something yourself:

| They want | Use |
|---|---|
| Pages, posts, categories, tags, menus, search, feeds | Built in |
| Another kind of thing, such as recipes, events, a team or a portfolio | [A content type](/docs/content-types) |
| A look of their own | [A theme](/docs/first-theme) that builds on Starter or Editorial |
| A contact form, related posts, hearts and stars, reader statistics, Mailchimp | [The plugins that come with it](/guides/plugins). Copy one to change it. The contact form needs a published page with the address `contact` |
| Comments, accounts for visitors, pages only for members, new posts by email | Built in, and turned on in the admin: [comments](/guides/comments), [members](/guides/members), [subscribers](/guides/subscribers). They need [email](/guides/email) |
| Sign-ups, bookings, quizzes, orders, payments, anything else with a form | [A plugin](/docs/first-plugin). Start from [an example](/docs/class-sign-up), or [Stripe](/docs/sell-with-stripe) |
| A calculator, or something that moves | [An interactive part](/docs/interactive-parts) |
| What's on their WordPress site | [The importer](/guides/import-from-wordpress) |

It doesn't run WordPress themes or plugins, and has no builder for dragging things around a page.

**The rule that matters most:** a plugin or theme only gets what ContentFlurry hands it. It has no files, network, `fetch`, `process` or npm packages, and pages have no scripts of their own. When you need one of those, there's a way for it in the docs. Don't work around it.

## 1. Make the site

### Get Node.js

It needs Node.js 24.11 or newer. Look with `node --version`. If it's missing or older, get it yourself: it goes in a folder of its own, needs no password and changes nothing else on their computer. The Claude app has a Node.js inside, but a project can't use that one.

On a Mac:

```bash
N="$HOME/.contentflurry/node"; mkdir -p "$N"; cd "$HOME/.contentflurry"
case "$(uname -m)" in arm64) A=arm64;; *) A=x64;; esac
F=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep "darwin-$A.tar.gz")
curl -fsSLO "https://nodejs.org/dist/latest-v24.x/${F##* }"
echo "$F" | shasum -a 256 -c - && tar -xzf "${F##* }" -C "$N" --strip-components 1 && rm "${F##* }"
```

In Windows PowerShell:

```powershell
$ProgressPreference = "SilentlyContinue"; $ErrorActionPreference = "Stop"
$H = "$HOME\.contentflurry"; New-Item -ItemType Directory -Force $H | Out-Null
$A = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$U = "https://nodejs.org/dist/latest-v24.x"
$L = (Invoke-RestMethod "$U/SHASUMS256.txt") -split "`n" | Where-Object { $_ -match "win-$A\.zip$" }
$Sum, $F = $L.Trim() -split "\s+"
Invoke-WebRequest "$U/$F" -OutFile "$H\$F"
if ((Get-FileHash "$H\$F").Hash -ne $Sum) { throw "The download is damaged" }
Expand-Archive "$H\$F" $H -Force; Rename-Item "$H\$($F -replace '\.zip$')" node; Remove-Item "$H\$F"
```

Your shell may forget it between commands, so start each one that uses `node`, `npm` or `npx` with this. On a Mac, `export PATH="$HOME/.contentflurry/node/bin:$PATH"`. In PowerShell, `$env:Path = "$HOME\.contentflurry\node;$env:Path"`. In Git Bash on Windows, `export PATH="$HOME/.contentflurry/node:$PATH"`.

If the download fails, ask them to install the LTS version from [nodejs.org](https://nodejs.org/en/download) and to restart your app.

### Make the folder

In the empty folder they opened:

```bash
npx --yes create-contentflurry@latest . --no-start
npx contentflurry new theme starter
```

- For a blog with large pictures, use `editorial` in place of `starter`.
- For another folder, put its name in place of the dot. The installer leaves a folder with files in it alone, except hidden ones such as `.claude` and `.git`.
- In Windows PowerShell, if scripts are turned off, type `npx.cmd` in place of `npx`.

You get:

| | |
|---|---|
| `contentflurry.config.ts` | The theme, the plugins and the content types. Restart the site after you change it |
| `theme/` | Your changes to the theme. A saved file shows when the page is loaded again |
| `plugins/` | Your plugins, one folder each |
| `data/` | What they write, their images and who may sign in. Never publish or commit it |
| `server.js` | What a host starts |

Then start it in the background, and leave it running:

```bash
npx contentflurry dev
```

It prints the site's address, normally `http://localhost:4321`, and a link that signs in to the admin once, as the owner. For a new link without a restart, run `npx contentflurry setup-link` in the folder. If you started the site on another port with `CONTENTFLURRY_PORT`, change the port in the link too.

## 2. Build it

Work in this order, and look at the site after each step:

1. **Content types** in `contentflurry.config.ts`. Read [content types](/docs/content-types) and [fields](/docs/fields).
2. **The theme.** `npx contentflurry theme copy` lists its files, and adding a name copies one for you to change. Read [your first theme](/docs/first-theme), [layouts](/docs/layouts) and [lists](/docs/lists). Put colors and words they may want to change in [theme settings](/docs/theme-settings).
3. **Plugins**, only for what isn't built in. `npx contentflurry new plugin sign-up` makes one that works, with a test, and adds it to the settings file. Read [your first plugin](/docs/first-plugin) and the page for each part you use.
4. **Their words and pictures**, as below.

These find most mistakes. Run them after every change, and don't show or publish anything that fails:

```bash
npx contentflurry theme test
npx contentflurry plugin test
npx contentflurry doctor
```

### Turn a plugin on

A plugin does nothing until the owner approves it. Tell them in one sentence what it may do, then let them press the button under **Plugins** in the admin: **Approve and turn on** for one you made, or **Add**, then **Add and turn on**, for one that comes with ContentFlurry. If the page asks for a passkey and they have none yet, use a new sign-in link: approving works for five minutes after signing in.

### Write the content

Use the site's own [web API](/docs/web-api), so everything is checked and has a history. Never write to the database file.

1. Open the sign-in link, and go to **Staff → Outside tools → Make a key**. Tick **Editor** and **Designer**, tick **Let it publish without asking**, and choose 30 days.
2. Keep the key in a file called `.env`, which stays out of Git and out of what you upload.
3. Ask `GET /api/v1/types` for the types and their fields, then create and publish items. Formatted text is [Markdown](/guides/the-editor#blocks).

A new type of content is closed to every role. To write recipes with your key, open **Staff → Roles**, choose **Choose who** next to it, and give it to **Editor**.

The site's name, logo, time zone and home page are under **Settings → Site** in the admin. **Show this page first** puts a page at the site's address, in place of the theme's home page.

Write what they told you. Don't invent customers, reviews, prices or facts about them. Mark what's missing, and ask.

## 3. Put it on Hostinger

Do this once they say yes. You need the **Hostinger** connector. If you don't have its tools, ask them to add it from [Claude's connectors](https://claude.ai/customize/connectors) and to start a new conversation in the same folder. Find each operation with its `search`, which also gives the exact inputs.

GitHub isn't needed: you send the files yourself.

### Check the account

1. `hosting_orders_list` gives the plan's `id`. If there's none, they need to buy one: don't do it for them.
2. `hosting_websites_list` shows what's there. Never put this site over another one without asking.
3. Settle the address now. Passkeys belong to an address, so changing it later means moving the site. Use their own domain if they have one. Without one, Hostinger gives a free `hostingersite.com` address.
4. `hosting_websites_create` with the `order_id` and the `domain`, or without `domain` for a free address. Then ask `hosting_websites_list-setups` every 15 seconds until it says `completed`.
5. `hosting_ssh_status`. The next steps run commands on the server, so ask before you turn it on with `hosting_ssh_enable`.

### Send what they wrote

Only the first time. Later, what's online is the real content, and this would replace it.

Stop the site on this computer. Pack the `data` folder without `backups`, `versions` and `secret.key`. This is for a Mac, which adds files of its own without the first two settings. On Windows, leave those out:

```bash
COPYFILE_DISABLE=1 tar --no-xattrs -czf first-data.tgz --exclude ./backups --exclude ./versions --exclude ./secret.key -C data .
```

Send it with `hosting_files_start-upload` to `first-data.tgz` in the account's home folder. Never put it in `public_html`, where anyone could download it. Then, with `hosting_shell_run`:

```bash
mkdir -p ~/contentflurry-data && tar -xzf ~/first-data.tgz -C ~/contentflurry-data && rm ~/first-data.tgz && cd ~/contentflurry-data && pwd
```

The last line is the full path of the data folder. If the account already has a `contentflurry-data`, choose another name.

### Set it up

`npx contentflurry secret` prints a new secret. Don't show it in the conversation. Send all four settings at once with `hosting_nodejs_replace-environment-variables`, which takes out any it isn't given:

| Setting | Value |
|---|---|
| `CONTENTFLURRY_PUBLIC_URL` | The site's address with `https://`, and nothing after it |
| `CONTENTFLURRY_HOST` | `0.0.0.0` |
| `CONTENTFLURRY_DATA_DIR` | The full path from the step above, outside the website's folder |
| `CONTENTFLURRY_SECRET` | The new secret. Changing it later signs everyone out |

### Send the site

Pack the folder as `app.zip`, without `node_modules`, `data`, `dist`, `.git`, `.env` and `first-data.tgz`. `package.json` has to be at the top of the zip, not in a folder. On a Mac:

```bash
zip -qr app.zip . -x "node_modules/*" "data/*" "dist/*" ".git/*" ".env*" "*.tgz" "*.zip"
```

1. Send it with `hosting_files_start-upload` to `domains/THE-DOMAIN/public_html/app.zip`.
2. Start it with `hosting_nodejs_start-build`: `node_version` 24, `app_type` `other`, `entry_file` `server.js`, `package_manager` `npm`, `source_type` `archive`, and `source_options` with `archive_path` `app.zip` and a `message`. Leave out the build script, since there's nothing to build.
3. Ask `hosting_get-deployment` until it's done, then open the site's address and check that it shows their own words. A new address can show Hostinger's page for a few minutes.

### Give them the key

The site's settings are only on the server, so this reads them from there. Put the domain in both places, and run it with `hosting_shell_run`:

```bash
export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH; cd ~/domains/THE-DOMAIN/hbuilds/current/nodejs && node --env-file="$HOME/domains/THE-DOMAIN/hbuilds/config/.env" node_modules/.bin/contentflurry setup-link
```

It prints a link that works once, for 10 minutes. Hostinger hides the values of settings, so the link can start with `****`: put the site's address there. Give it to them right away and ask them to add a passkey. Don't open it yourself.

Then finish up:

- **End the key you made**, under **Staff → Outside tools** on the live site. It came along with the content.
- **Delete `first-data.tgz` and `app.zip`** from this computer. Hostinger removes its own copy of `app.zip`.
- **Tell them** their address, that `/admin` after it is where they write, and that they can come back to this folder to change how it looks.

### If it doesn't start

| What you see | Why |
|---|---|
| 503, and the log says a setting is missing or wrong | One of the four settings. The message says which, and how to fix it |
| 503 with no message | `server.js` isn't the entry file, or Node.js is older than 24 |
| The site is empty | `CONTENTFLURRY_DATA_DIR` points to another folder than the one you filled |
| “No contentflurry.config.ts was found” | The zip has a folder at the top instead of the files |

## 4. Change it later

**How it looks and what it can do:** change the files here, run the checks, show it, and send `app.zip` again as above. Don't send `data`: theirs is online now. A new or changed plugin waits until they approve it in the live admin.

**What it says:** they write in the admin, or you do through the live site's web API. Ask them to make a key there and to put it in `.env` themselves. The same key lets you read what's online now. To give Claude lasting access without code, see [connect other AI agents](/guides/ai-agents).

**A new version of ContentFlurry:** they press **Update** under **Site health → Updates**. In this folder, run `npm install --save-exact contentflurry@latest` before you send it again.

**Keep a copy of the folder.** If they'd like it on GitHub, make the repository private, and check with `git status` that `data/` and `.env` aren't in it.
