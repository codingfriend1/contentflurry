# Decisions

The choices that shape ContentFlurry, and why. How the code works is in [the code docs](README.md).

Add a decision to the subject it belongs to, with the next number: **D-214**. When one changes, rewrite it here under its number or remove it, so this page only says what's true today. The history is in git. Numbers aren't used twice, so some are missing.

## Foundations

- **D-001. TypeScript everywhere, on Node.js 24 or newer.** One language for the core, themes, plugins and the admin means one thing to know before changing any of it.
- **D-018. No build step.** Node runs the TypeScript as it is, so what you read is what runs. Only syntax Node can strip is used.
- **D-019. SQLite, built into Node.** A site is one file to copy, back up and move. There's no native package to build for each computer.
- **D-142. One broker, in layers.** Everything calls `broker.publish(…)` and the like. One door to the data keeps the permission checks in one place, and layers keep the file sizes readable.
- **D-146. Each table is described once, and asked in code.** The database, the Privacy page and restoring all read the same description. The query library is our own and small: it fits how versions and permissions work here, and adds no package.
- **D-149. One way to do work later.** A table made with `queue` is a waiting list, and `timers.every` does something every so often. Retrying, giving up and tidying up are the same for all of them.
- **D-143. Nothing is kept for older sites yet, except their data.** Until people rely on a release, a change replaces what was there. The database is described as it is now, and sites since 0.6.0 are brought up to date when they start. One made before that isn't opened.
- **D-015. MIT for everything.** One short license that people already know, for the core, the SDKs, the themes and the plugins. Agencies and businesses can use it without asking a lawyer. The price: someone can sell a closed version and give nothing back.
- **D-035. What one site needs stays in that site.** The core and the built-in themes only get what most sites would use.

## Content

- **D-006. Structure is code, settings are content.** A type can be described in the settings file or made in the admin (D-165), and both are the same from then on. Site settings are versioned like a page, so they have drafts, history and undo.
- **D-007. One draft for each item.** A live page can be edited without changing it, and there's nothing to merge.
- **D-008. Formatted text is ProseMirror JSON.** It can be checked, searched, converted and drawn anywhere, which HTML can't.
- **D-022. Agents write Markdown.** Models write it well. It's converted both ways in the core, and HTML in it is shown as text.
- **D-026. Footnotes, tables and videos are part of the format.** An imported post must come through editing unchanged. Videos use the players that track least.
- **D-089. Old HTML is kept as a block, and cleaned each time it's drawn.** A short list of what's allowed is written out as new HTML, so a better list also covers pages already saved.
- **D-123. Callouts, banners, buttons and features are core blocks.** Every theme draws them, so content doesn't break when the theme changes.
- **D-201. A video loads only when someone presses play.** Until then the page shows a picture with the title, a play button and whose player it is, so a reader's browser asks YouTube or Vimeo for nothing they didn't choose (invariant 10). It's a link to the video's own page, which a small script of core's swaps for the player, as any link marked `data-play` with a player's address. Browsers load a frame early, even a lazy one in a closed `<details>`, so the frame can't be in the page. Without scripts, the link still opens the video.
- **D-162. The editor shows a video's own player.** It's what visitors get, from the only two companies the admin's pages may show: YouTube, at the address that sets no tracking cookies before playing, and Vimeo.
- **D-136. A theme's own block is a name around ordinary blocks.** In another theme only the look goes, never the words.
- **D-148. One set of fields, `f`.** It describes content, and the settings of plugins and themes. Someone who can describe one can describe the others.
- **D-147. Links are followed by the name of the field.** `where: { categories: { slug: "dinner" } }` and `ctx.linked(post, "categories")` work the same in themes, plugins and the web API.
- **D-135. Changing a content type never loses content.** There are no migration files. Renamed and convertible fields move along, after a backup. The rest stays saved and is listed in Site health, because a site that won't start is worse.
- **D-163. A site can add its own fields to its content, in the admin.** They're part of the core, because a plugin would need its own drafts, history and permissions for them. They're real fields, so everything that works with a field works with them, and the theme decides where they show. A removed field is hidden and nothing in it is lost.
- **D-165. A site can make its own content types, in the admin.** Someone who doesn't write code should be able to keep books or recipes. One is made from a single word, starts with what a post has, and looks like a post until the theme knows it, so it's useful at once. It's closed until a role opens it, like any new type, and it can only be removed when it's empty, so nothing is lost. A plugin is for when a type has to do something.
- **D-166. An import makes the content types it needs.** Nobody should have to write a plugin before moving their books in. It asks first, because only the owner knows whether something deserves a type of its own, belongs with the posts, or was a plugin's own business.
- **D-180. Old hearts become ordinary ones, from nobody.** Each is a row like a visitor's own, so every count, list and deletion works without knowing about imports. They're numbered, so importing again adds only the difference.
- **D-187. The choices of a field can become content of their own.** A list such as genres often outgrows its field: each needs a description, or a page that shows what's in it. Then each choice becomes an item that posts link to, the way they link to categories. Nothing anyone chose is lost, also not in the history. WordPress themes and plugins often bring such a list, so an import suggests this for each one and keeps its old addresses. It's refused while a role or a publishing rule goes by the choices, because who sees what would change without anyone saying so.
- **D-188. A plugin can take over a content type the site made.** People import their books first and find the plugin for them later, or the other way around. Both should end the same, so the items, their addresses and any field the plugin doesn't have stay. Only a plugin whose type has pages can, since anything else would be private from then on, and the owner reads what it gets before turning it on. The name has to be the plugin's own, so it can't reach for someone else's type. If it can't take the type over, the plugin doesn't start, and the site does.
- **D-190. A type made in the admin can be renamed, emptied into another one, or removed with everything in it.** The first name is often a guess, and an import can bring in what a plugin has a better type for. A rename changes nothing else: addresses stay, and the roles, rules and links follow. A move asks about every field that has something in it, so nothing is lost without someone choosing that, and it's all or nothing. Roles don't follow a move, since the other type has its own, and the page says who can see the items from then on. A type that code links to, such as categories, can't move, because nobody could change that link. What can't be taken back makes a backup first.
- **D-193. Categories and tags can have fields of their own, and posts, pages, categories and tags another name.** On many sites a category is a thing itself, such as a book with a cover and its chapters. Without this, the owner kept a second record for each and wrote the same words twice. Only the words people see change. Code, addresses and the web API keep the first name, so themes and plugins still work.
- **D-189. A theme can name pages it has a design for, and the owner makes them with a button.** A theme can't add content itself. Without a list, nobody knows that a page called `/books` would come out special, and a moved site has menus that lead nowhere.
- **D-191. The order of a series belongs to the category or tag, not to each post.** A post can be in several, with a different place in each, and a number on every post would have to be changed on all of them to move one. It's one list, saved, published and undone with the category. A theme asks for it like any other order, and what has no place yet comes last, so a new part of a series shows up where people expect it.
- **D-197. The order of all posts belongs to the site.** It's one list in the site's settings, so it's saved, undone and backed up with them, and no post carries a number. It's put in order on the Posts page, not with the settings, which leave it alone. What has no place yet comes first, newest first, so a new post leads the home page, as it does on a blog. A theme asks for it with `orderBy: ["postOrder", "asc"]`, and the built-in themes' home pages do. Other content types keep a number field for an order, as an import makes them.
- **D-198. “Updated” is when the live version was saved.** Publishing, scheduling or sharing don't change what a page says, so the time comes from the version, not the item, and themes get it as `editedAt`. No field has to be kept up to date. An import gives the first version the old site's time, and a change that doesn't change what it says, such as a tidier title, can keep the time it had (`keepEditedAt`). Each version keeps that apart from when it was saved, so history stays in order. Only who manages people can do either, as with saying who wrote something.
- **D-164. An import asks where each old custom field goes.** Nobody can tell from a file which ones matter, so it lists them with an example and a suggestion before anything is copied. An old value never replaces what's here, so the same file can be imported again.
- **D-196. An import from a terminal does what the admin suggests.** It can't ask, and leaving every other type and field behind gave a different site from the same file. It says what it chose, and the admin is there for choosing otherwise. A file of answers would be one more format to learn for something done once.
- **D-141. A post gets its date when it first goes live**, unless someone chose one. Nobody should have to fill in today's date.
- **D-091. Site settings are fields of the `site` item.** There's one time zone for the site, so a post shows the same day to everyone.
- **D-090. The owner chooses where each kind of page lives.** All of them move at once or none do, and every old address redirects.
- **D-200. An old address moves for good, for an hour at a time.** A redirect is a 301, so search engines move what they know to the new address. It also says browsers may keep it for an hour: without that, a browser keeps it forever, and an owner who changes addresses again, or imports again, finds visitors sent to the old place.

## Writing and publishing

- **D-037. A visual editor that matches what's stored, node for node.** A text it can't hold exactly opens as Markdown, so opening something never loses part of it.
- **D-043. Autosave, with one version for each sitting.** Only the writer's own unpublished autosave is ever rewritten.
- **D-036. An edit by someone who can't publish cancels a schedule.** A timer must never put live what nobody with that right has read.
- **D-173. A change made in a list goes live at once, unless something else is waiting.** Putting live posts in a category shouldn't take a publish for each. Words someone isn't done with never go out along with it.
- **D-106. Advice shows where you publish.** It's worked out from the saved draft. Links to other sites aren't tested, because that would contact them.
- **D-155. One kind of rule for what has to be right before publishing.** When this, that must be so. Each is off, a warning, or a stop. The server checks them itself, for everyone, so they can be strict. They're data and read as a sentence, and all are off to start with.
- **D-116. Rules match text with `#`, `@` and `*`, not regular expressions.** Those can't be read back in a sentence, and a bad one can freeze the server.
- **D-115. Claude and plugins can suggest a rule.** It counts for nothing until a person turns it on. From then on it's the owner's, and a plugin can't change it.
- **D-096. The trash keeps things for 30 days.** What's put back is a draft, so going live stays a decision of its own.
- **D-133. A saved view is only an address.** It never shows anyone more than the list would, so sharing one needs no permission.

## Images

- **D-027. Images are files, and what they are comes from their bytes.** SVG isn't accepted, because it can hold scripts. The same image is stored once.
- **D-044. Smaller WebP copies are made with WebAssembly.** Phones download less, and there's no native package.
- **D-046. Where a photo was taken is removed before it's stored.** The picture itself isn't touched.
- **D-074. An image is private until something live uses it.** Privacy follows publishing, so nobody has to remember it.
- **D-107. The library's own page is the only source of images.** The editor and fields open the same one, so permissions are in one place.
- **D-108. Replacing an image changes the pages, not the file.** An address always gives the same bytes, and each page's history can undo the swap.
- **D-131. The owner marks the part that matters.** The core keeps it in view in every theme, so themes do nothing for it.
- **D-192. An image in the text has a side and a size in words, not in pixels.** Left or right, and small, medium or large. The theme says how wide that is, so it fits every theme and a phone, and Markdown can say it too.
- **D-132. An image is in one folder or none.** A folder is only a name, so there's nothing to set up or clean.
- **D-172. Tags on images are words on the image, not content.** They're for the team, so they have no pages, addresses or drafts, and one that nothing has is gone.

## Who may do what

- **D-158. A role is a list of permissions, and permissions only open things.** Each has `can`, `tables`, `fields`, `whose` and `if`, always written out. Everything starts closed, also kinds of content added later. Publishing is writing the field `published`, which `all` never includes.
- **D-070. No rule takes access away.** “What can this person do?” has one answer, whatever order roles are read in. **Check access** asks the same question as the real action, so it can't disagree.
- **D-157. Comparisons use MongoDB's words**, like `$gt` and `$in`. Many people know them, and they're plain JSON. What arrives from outside is refused when a name starts with `$`.
- **D-077. People can hold several roles, and join several groups.** Groups can't contain groups, because that makes it hard to see who has what.
- **D-150. Every change starts with `allow` and is made with `change`.** One without a line in the activity log isn't saved, so the first test that runs it finds the mistake.
- **D-076. Big changes ask for a passkey used in the last five minutes.** That's who has access, what code runs, restores and other people's data. Owners can add more actions, but not take these away. Stopping trouble never asks.
- **D-094. What's typed into a form with a secret waits while someone confirms.** It stays in the server's memory for 15 minutes, and is never written down or sent back.
- **D-073. A preview link is checked against whoever made it, each time.** It's a copy of their access, so it can't outlive it.
- **D-079. Access can end on a day, or be paused.** It's checked whenever someone is looked up, so it holds at once and everywhere.
- **D-088. One place decides who can open a page.** The broker gives each principal the audiences it can open, so lists, search and feeds leave the rest out by themselves.
- **D-160. A page can be only for the team.** Visitors get the ordinary not-found page, and nothing tells them it exists.

## Signing in

- **D-060. Passkeys, and no passwords.** A passkey that checks a finger, face or PIN is two factors. There's nothing to phish, reset or leak.
- **D-151. One library for signing in, with separate lists for the team and members.** Nothing from one works in the other. Too many wrong tries stop only the address they came from.
- **D-153. The team can also sign in by email, when a manager turns it on.** It never counts as confirming, so a mailbox someone got into isn't enough to take over a site.
- **D-152. An email has a code and a link.** Opening the link only shows a button, because mail programs open links to check them.
- **D-087. Members aren't the team.** They're in tables of their own, so a mistake in one can't open the other. Only an email address is asked for.
- **D-092. A new site starts with a passkey, then content, then a name.** The step is worked out from what exists, so nothing about progress is stored.

## Privacy

- **D-062. Keep as little about people as possible**, and say what's kept and why on the Privacy page. Anyone can have a copy of what the site holds about them, and can be erased.
- **D-064. Erasing asks what happens to their work.** It's deleted when it's theirs to take away, and otherwise stays without their name.
- **D-065. An erasure is done again after a restore.** Otherwise an old backup would bring the person back.
- **D-058. The activity log has sign-ins and refusals too.** Addresses are shortened, what was sent isn't kept, and lines go after 90 days.
- **D-066. Server logs have ids, not names.** Logs leave the site, so an erasure can't reach them.
- **D-138. A public name is the person's own choice.** The name on their account was given for the admin, so it isn't shown without asking. Someone made from an old WordPress author starts with the name visitors already saw there.
- **D-161. Whoever makes a post is its author.** There's no separate list of authors to keep in step with the team. A post shows its maker's public name, or else their role. An import asks who each old author is: you, someone here or a new account. Who manages people can give a post to someone else, and what a role opens as “own” goes with it.

## Errors and logs

- **D-169. The activity log shows when something else changed it.** Each entry has a seal made from what it says, the one before it and the site's secret. The site still takes out what's old and who someone was, and seals the log again, but never over a seal that didn't fit. It can't show what someone with both the database and the secret did. For that there's the server log, which has a copy of each entry.
- **D-054. Every error has a code, a plain message and a fix**, as Problem Details (RFC 9457) for scripts and as a page for people.
- **D-067. Details stay on the server.** Everyone else gets a reference. Only `contentflurry dev` shows them, to someone on the same computer.
- **D-069. The owner can read recent errors in the admin.** They're in a file and not the database, so a broken database can still be reported.
- **D-055. The log hides secrets and addresses by itself**, so a careless line can't leak one.
- **D-063. Logs are readable in a terminal and JSON elsewhere.**

## Themes and pages

- **D-005. Pages are kept until something they read changes.** Stale pages are the worst bug, so tags are simple, and a test compares kept pages with fresh ones.
- **D-202. A list can have what's worked out from the text without the text.** A query's `fields` can ask for `words`, `summary` and `embeds`. They're worked out where the data is, as the list is read, and only they go into the sandbox: carrying 200 bodies there took a second. They aren't stored, so nothing has to be kept up to date, and they're on the item, not in `data`, so they never take the place of a field with the same name.
- **D-194. Publishing one post keeps the pages of the others.** A page found at its own address can only change when its item does, or when addresses move for a whole type or a redirect is made. So it isn't tagged with every address that comes or goes, and only the lists, the home page and pages that weren't there are drawn again. On a site with 500 posts, that keeps 500 pages instead of none.
- **D-195. The site compresses what it sends, but not for someone signed in.** Many hosts do it in front of the site, and a plain Node server doesn't, so pages took five times longer to arrive there. Compressing a page with a secret in it, beside words a visitor can choose, can give the secret away a little at a time (BREACH). A request with a cookie or a key gets the page as it is.
- **D-020. Themes run in QuickJS, in WebAssembly.** Node's own permissions don't block the network in every version. In the sandbox there's only what we hand in.
- **D-170. The sandbox has a thread of its own, which the site can end.** QuickJS can't stop in the middle of something built in, so one odd line in a plugin could freeze the whole site for good. While a page is drawn, the site answers other visitors, so a kept page goes out at once instead of waiting behind a slow one. Two pages are drawn at a time: a third would only share the same CPU, and cost a thread. Something can change while a page is drawn, so that page isn't kept. It costs less than half a millisecond a page and about 10 MB.
- **D-184. A theme reads as little as it can.** Every read crosses from the sandbox to the site and back, so `ctx.get` asks once for each item in a page, and `ctx.query` can name the fields it needs. With 500 posts, an article in Editorial took 160 ms to draw and now takes 45 ms.
- **D-021. Themes import only from a short list and their own files.** They're compiled in plain JavaScript when the site starts.
- **D-156. Themes and plugins are both extensions.** One table keeps every version, and one class finds, checks, updates and undoes them.
- **D-032. Claude proposes a whole version, and a person uses it.** It can be previewed first, and undone without a terminal.
- **D-097. An update combines changes in different places, and guesses nothing when they clash.** A wrong guess in a theme is hard to notice.
- **D-052. Each theme keeps its own settings**, so trying another one loses nothing.
- **D-061. A theme can recommend kinds of content and plugins.** Nothing is added by itself.
- **D-121. A theme can come from npm.** One file is read in memory and nothing in it is run. It has to show the home page in the sandbox before it's offered.
- **D-122. A theme has places, and the owner chooses what plugins show in each.** Every piece has a place to start, so nobody has to set it up, and changing themes loses nothing.
- **D-124. A plugin's piece can be put in a text by its name.** With the plugin gone, visitors see nothing and there's nothing to clean up.
- **D-127. Interactive parts run in frames that can't reach the site.** The admin is at the same address, so a script in the page itself could act as the owner. Plugins and themes have the same ones. A page can only frame the site itself and video players, or a part could quietly open another website in its frame and take what was typed along. A link the visitor presses still can, as any link.
- **D-128. Part of a page can be drawn again while the rest is kept.** Everyone sees the same one, because a theme that knew who's looking could send it away.
- **D-175. "Show more" is a link to the same page with a longer list.** It works without scripts, in any theme and for several lists on a page. A small script of ours puts only the new items in place. An address can name a view and how long each list is, and nothing else reaches the theme, so every page is still the same for everyone and can be kept. Anyone can make up such addresses, so only a few of them are kept at a time.
- **D-174. A theme can build on one of ours, a file at a time.** A copy never gets our improvements, so only what differs is in the site's folder. The two are joined before anything else looks at them, so previews, updates and Claude see one whole theme. It can't build on a theme from npm, because that one could change or go away.
- **D-120. Editorial is the flagship, and Starter is the plain one to build on.** ContentFlurry ships with just these two, to stay light.
- **D-130. Every category and tag has a feed**, at WordPress's addresses too. `llms.txt` follows the same switch as search engines.
- **D-086. Search forgives typos, and says when it did.** The site's own words are the dictionary, so it works in any language and asks no service.

## Plugins

- **D-167. A plugin can count what visitors press, without knowing who.** Hearts and questions are wanted everywhere, and shouldn't need a script from a stranger or a name from a visitor. So the site draws the plugin's piece again after each press, with one small script of ours. Each browser keeps a random number and the site keeps only a hash of it, made differently for every page and question, so two votes can't be traced to one person. A plugin lists its answers up front and nothing else can be stored. The cookie is only for `/_p`, so pages stay the same for everyone and can be cached. Someone who clears their cookies can press again: that's the price of not knowing people.
- **D-176. The site can count its readers, without knowing who.** Every site wants to know what's read, and other tools answer that by following people. Ours is off at first. A view is one row: the day, the page, how long, how far, where from in a word, and what kind of device. There's no visitor number, not even a scrambled one, and nothing on the device, because storing something there is what most laws ask consent for. The price is no number of different or returning visitors. A browser's name and the address someone came from are read once and dropped. It's in the core and not in a plugin, so there's one script to trust and one set of numbers, which plugins can build on.
- **D-177. Lists go by what's read and liked most as of the last ten minutes.** Going by the newest number would draw those pages again after every read. Likes are what a plugin says are likes, so one star never counts as one. The totals a theme can show come from the same moment, so a page looks the same whether it was kept or drawn again.
- **D-030. Plugins run in the same sandbox as themes.** There's one kind of wall to test, and Claude can write one without a compiler.
- **D-140. A kind of content a plugin brings is private, unless it has a `route`.** One that stored something in private can never get pages, so an update can't publish what visitors sent.
- **D-199. A plugin's content can be for everyone without pages: `shown: true`.** Videos from another site or testimonials belong on other pages, and a page each would only be in the way. What's live is read like a post's, by visitors, themes and the web API, and it's content in the admin. It has no address, so it isn't in search or the sitemap. It opens nothing a `route` didn't already, and as with a `route`, the owner is told before adding the plugin, and a type that stored something in private never opens.
- **D-109. Plugins react after something happened, and on a schedule.** Events say which item, not what it says. They're saved with the change, so none is lost and none holds it up.
- **D-110. What a plugin tells other plugins is listed in words, and approved.** Otherwise one that may collect addresses could pass them to one that may not.
- **D-113. A plugin can only warn before publishing.** Code we didn't write shouldn't decide what goes live. The worst a bad one can do is nag.
- **D-117. A plugin contacts only the services the owner approved.** The core adds the key, so the plugin never has it. No check can stop a plugin sending what it may read, so the approval says plainly what that is.
- **D-206. A service can tell a plugin something, and the site checks the service's signature.** Shops, donations, bookings and memberships hear from a payment service when a payment goes through, so a plugin lists `hooks`, each at `/_hook/<plugin>/<name>` and from one of its `services`. A service that signs has its signing secret typed in by the owner and kept like a key, and the site checks each message before the plugin hears of it, so a plugin never holds the secret and can't forget to check. Stripe's style, with a time that keeps an old message from being sent again, and a plain HMAC of the body cover most services. One that doesn't sign is passed on marked unsigned, for the plugin to ask the service. Services send again when unsure, so plugins note what they've handled.
- **D-207. A plugin keeps counts that change all or nothing.** Stock, seats and places go wrong when two people take the last one, or when an order of several things gets some of them. `ctx.adjust` changes several counts in one transaction, each within its own `min` and `max`, and changes none when one would cross its limit. Counts are whole numbers, by a name and key the plugin chooses, kept apart from content so a sale doesn't make a new version of a product. They're the plugin's own like its votes, so they need no permission, and they stay when it's removed.
- **D-208. A plugin keeps things for a visitor who hasn't signed in.** Carts and half-finished bookings need somewhere to live before anyone has an account. A plugin declares each in `remembers`, with words and a number of days (at most 90), and the owner approves them. The site finds them by the browser's existing `cf_voter` number, scrambled for each plugin and name, so they can't be joined up. They're only read for the visitor who asks (null in pages everyone gets), only written in routes, expire after their days, stay out of backups, and appear in the privacy notice. A plugin keeps ids and amounts there, and asks for an email at checkout.
- **D-209. A plugin sends visitors to a service's page, and emails the people who give it their address.** Paying, booking and donating happen on a service's own page, and end with a receipt. A service in `services` lists `redirects`, its hosts a route may send visitors to, which the owner approves; any other address a route returns is ignored, so a plugin can't be used to send people anywhere. `emails: { what }` lets `ctx.email` send plain text to one address at a time. Core ends each with the site and the approved reason, sends at most 100 an hour per plugin and 5 an hour per address so a form can't be turned against someone, and keeps only the address once it's sent. A member who is erased has theirs removed.
- **D-210. Money is a number field with a currency, saved in its smallest unit.** Prices, gifts and fees need amounts that add up exactly. `f.money({ currency })` is `kind: "number"` with `int: true` and a `currency`, so it sorts, filters and works in rules like any number, with no new kind to teach. It's saved in cents (or yen, or fils), and the admin shows and takes it as people write it, such as 12.50. Owners can add one under Content types. One field has one currency, checked against the ones that exist. Themes use `formatMoney` and plugins `ctx.money` to show it.
- **D-211. A type can be about people: their items go in their export, and their details come out when they're erased or after a set time.** Customers are members, and a guest's order keeps the address they typed. A type says `personal: { email, fields, forTax, days }`: the field with the address, the other fields about the person, which of those the law needs on the record, and how many days after the last change the details are kept. Items whose address matches a member's (in any version) are in that member's export. Erasing the person, or `days` passing, takes those fields out of every version and keeps the rest, such as what was bought, when and for how much, since shops have to keep sales records and Shopify does the same. A plugin with such a type gets `ctx.member()` in routes, the signed-in member's id and address, so it can file new orders under them and find ones from before they had an account by the same address. The owner approves this in words, field by field.
- **D-213. Details the law needs on a record stay until the law no longer needs it, as the owner sets it.** GDPR (Article 17(3)(b)) and the CCPA let a business keep what a legal duty such as tax needs, only for that and only as long as the law says. Fields in `forTax` stay when someone is erased, and go once the record no longer has to be kept: the years the owner sets on the Privacy page, counted from the end of the year of the sale, which is the longest way the places listed count. The owner picks where the business keeps its books, which brings that place's years and a link to its rule (United States 7, United Kingdom 6, Canada 6, Australia 5, Germany 8, France 10), or sets years of their own, from 1 to 30. When the law changes, changing the years lets go of what's no longer needed within the hour. The Privacy page also takes a guest's details out by their address, for someone who asked and never joined.
- **D-212. Plugins give members levels, and a page for members can be kept for one.** A plugin names its levels in `levels`, each with a name, what it's for and a `join` page; the owner approves each. `ctx.grantLevel(email, level, until?)` and `ctx.endLevel` give and take its own levels only, by address, so a guest who pays before they join has it once they do. Levels are kept by address with an optional end; one that ended is ignored at once and removed a day later. A page for members can say `level`; members without it who are signed in get a 403 page that names the level and links to `join`, and lists, search and feeds leave it out for them as for guests. Pages are cached per set of levels, so members with the same levels share them and no page says who a member is. The owner sees, gives and takes levels on each member's page. Only one level per page: a page for several levels can be two pages, and a plugin can give a higher level along with the lower one. Images used only on pages kept for a level open only for members with it, and search puts a typo right only with words on pages the searcher can open.
- **D-182. Google is reached with a service account the owner adds, not an app of ours.** Signing in for a person needs an app registered with Google, which every owner of their own server would have to make. A service account is a key file, so it is locked and tied to its address like other keys. The site signs in at a fixed address, never the one in the file, the token goes to nobody but Google, and the plugin only ever has the answer.
- **D-101. Plugins are added in the admin, and updated only when someone says so.** What's shown is what's approved. Removing one keeps what it collected.
- **D-105. A plugin can come from npm by its name.** npm itself never runs, because package scripts and dependencies are the risky part.
- **D-103. A plugin's settings are drawn by the admin.** They outlast removing it.
- **D-102. Developing uses the real sandbox.** It loads in milliseconds, and can't differ from a live site.
- **D-104. Types come with the package.** They list neither a browser nor Node.js, so an editor marks what the sandbox doesn't have.
- **D-178. A plugin's admin page is described, and the admin draws it.** The admin is at the site's own address, so a plugin's script there could do anything the owner can. So a page is nodes like a piece, and charts are numbers the admin turns into SVG, each with its numbers as a table. It shows to roles that may `see` plugins, so editors can read a plugin's stats without managing plugins.
- **D-179. A plugin can explain words in the text.** It gets the text it may read, and says which words open what note, as data. Core marks them before the theme draws the page, so no plugin changes HTML, nothing is saved in the text, and headings, links and code stay as they are. The browser's own popover opens a note, so it needs no script. What a plugin lacks, such as a definition, it fetches once, apart from the page. So a page never waits, only what's really on the site is fetched, and visitors never contact another service.
- **D-181. Plugins read readers as totals, grouped one way, and never on a page.** One script counts and one table keeps it (D-176), so a plugin builds charts on the same numbers the owner sees, behind `readers:read`. It gets rows of totals and averages, which is all there is: no row is about a person. No role holds it but the Owner's and Manager's, so only they can open the admin pages of a plugin that has it. A page that isn't open to everyone has no title there, so a plugin learns nothing about drafts or private pages. A piece of a page can't ask, since it would be out of date after every reader and drawn again each time.
- **D-134. There's a built-in plugin for each way to build.** Each is short, useful and meant to be copied.

## AI and other tools

- **D-011. Agents propose, and people publish.** Publishing takes a permission of its own, because what an agent reads can mislead it.
- **D-078. An agent never does more than the person it works for.** Both have to be allowed. Otherwise anyone could borrow its access.
- **D-017. ContentFlurry runs inside the Claude desktop app.** There's nothing else to install, and no key or bill for each use.
- **D-082. Other tools use keys, and a key is an agent.** It has roles, an end date and the limits of whoever made it, so there's no second set of rules.
- **D-126. Agents on the web connect at `/mcp` with the same keys.** The protocol is a small file of our own, because the official package brings about ninety others. A site never fetches an address an agent chose.
- **D-010. The web API is REST, described with OpenAPI.** It's simple to cache, to check and to use.
- **D-084. Webhooks say what happened, and nothing of what it says.** A leaked address gives little away, and a tool reads the rest with its own key.

## Members and comments

- **D-137. Comments are in the core, off at first, and only from members.** Confirming an email address stops most spam without a captcha or another company. Comments are plain text, and agents can't read them, because anyone can write one.
- **D-168. Whoever is answered gets an email, and can change what they wrote.** An edit waits where the same words would as a new comment, so approval can't be tricked. The email doesn't repeat the answer, and stops with one press.

- **D-183. Emailing new posts to subscribers is in the core, and not a plugin.** It's off at first. A plugin can email only the owner, because one that could write to anyone could send spam in the site's name, and it would have to see the whole list. Nobody is on the list before they press a button in an email, since anyone can type in someone else's address. Subscribers aren't members: they have an address and nothing to sign in to. An email can't be taken back, so a new page waits ten minutes first, or until a time of day the owner chose, and what's old or imported sends nothing. The site counts what it sends and stays under a limit the owner sets, because a mail provider blocks an account that sends too many. Only people who run the site can see the list, and the list survives a restore, so nobody who stopped comes back.
- **D-185. What goes to subscribers at the same time is one email, and a theme can draw it.** A list that hears about three posts in a day shouldn't get three emails, and each one counts toward the mail account's limit. The email is drawn once for everyone, so a theme never learns who is on the list, and the site puts in each person's own link to stop. Its pictures have the same address for everyone, so they can't tell who opened it. Before a theme's version there's a plain one with the owner's logo, color and words, and it's also what people get when the theme's fails.
- **D-186. The Mailchimp plugin keeps its list in Mailchimp, apart from the site's own.** A plugin never sees the site's subscribers (D-183), so it has a form of its own and signs people up there, where they confirm and stop. A new post becomes a draft there unless the owner chose to send it right away, because an email can't be taken back. It remembers which post has which email, so trying again never makes two.

## Moving in

- **D-028. The address of a WordPress site is enough to import it**, without a plugin or a password. Only public addresses are fetched.
- **D-159. A file from WordPress's own export works too**, and has what was never public. Both ways share everything after reading, and one can follow the other.
- **D-139. Comments come along, with the address each person gave if the owner wants.** It's the only way someone can prove an old comment is theirs. Nobody sees it, and nobody is emailed until they've signed in with it: WordPress never checked those addresses, so some belong to other people.

## Running a site

- **D-045. `contentflurry start` is for a real address.** It trusts the address it was given and not the request's, and never prints a sign-in link.
- **D-056. It doesn't start with a mistake that matters**, such as a weak secret or no HTTPS, and says how to fix each one.
- **D-057. `contentflurry deploy` asks and explains, and writes no files.** So a secret can't be committed by accident.
- **D-042. Any site can be exported as plain files.** A small one needs no server, and every owner can leave.
- **D-144. Every backup is complete.** It's compressed, with images linked. Saving only what changed would take less room, but one lost piece would break all that follow.
- **D-038. A restore happens in place, in one step**, after a backup of how things are now.
- **D-093. Backups elsewhere are locked before they leave, with a key only the owner has.** The site's own secret is lost with the server, and known to whoever breaks into it.
- **D-095. Setting up storage starts with the company.** Each names the same four values differently, so its own words are used, and an error says which box and why.
- **D-085. Email goes through an account the owner already has.** SMTP works with all of them. The password is locked and tied to its server.
- **D-125. What visitors send is limited, and counted by an address they can't make up.** Nothing a visitor does can turn off a plugin.
- **D-205. A theme's time is its own code's.** Just after a site starts on a small shared server, a new thread and the site's first answers to a theme's queries can take longer than the theme's whole two seconds, so readers saw an error on a page that's drawn in a tenth of that later. A new thread's start doesn't count, and the site's time answering a theme's calls adds to its time, up to 5 seconds a run, so a theme that asks without end still stops.
- **D-204. The site's name with or without www leads to its address.** Many hosts serve a site at both, and search engines then find every page twice. Only that one other name is sent on, with a 301 for GET and HEAD. A host can also reach the site by a name of its own, such as a preview address or `localhost` for its checks, and sending any other name to the address could lock out the host's own proxy.
- **D-203. A page for everyone may be kept a minute anywhere on the way.** It's the same for whoever asks, signed in or not (invariant 4), so it says `public, s-maxage=60`, and a host's network in front of the site answers a crowd for it. Browsers ask each time and get a 304 with its ETag when it hasn't changed. The cost is a minute: a page made private or unpublished can still be seen that long. Pages for members or the team, errors and anything with Cloudflare set up, which is told of each change instead, aren't kept this way.
- **D-129. Cloudflare can keep copies of pages.** The site clears what changed, twice, because a page can arrive there just after a change. Copies last an hour at most.
- **D-171. What comes from npm has to carry npm's signature.** A checksum comes from the same place as the file, so it only shows that the file arrived whole. npm's keys are part of ContentFlurry, because a key that's asked for could be changed as well. When npm gets a new key, a site has to be updated by hand once.
- **D-098. A site asks npm for new versions only when the owner wants it to.** It says nothing about itself.
- **D-099. Updating swaps the version inside the running process.** Many hosts don't restart a site that stops. If a page stops working, everything goes back.
- **D-083. Two packages on npm, with ours inside.** There's one thing to install and one version to know, and no inner name for a stranger to take.

## The admin

- **D-025. Pages are drawn on the server, and work without scripts.** Small scripts add speed. It's less code, loads at once, and has strict security rules.
- **D-047. The admin's scripts come from the site and talk only to it.** They fetch the same pages a link would, so there's one place that checks who may see what.
- **D-154. A page says what it's called and shows, and the frame does the rest.** Lists and forms stay HTML, since they differ in what matters to the person using them.
- **D-100. Browser tests use the Chrome that's there**, and follow links, so a new page is checked without being listed.
