---
title: Your own site, built by Claude
section: Get started
order: 6
summary: No code and no experience needed. You describe the site, Claude builds it, and Hostinger puts it online.
---
You don't need to know how websites work. You'll set up four things once, then paste one message, and Claude does the technical part. Take it one step at a time. Nobody can see your site until step 7.

**What you need**

| | What it's for | Cost |
|---|---|---|
| A Mac or Windows computer | Claude builds the site on it | |
| [Claude](https://claude.com/pricing), **Pro** or higher | Builds and changes your site | Monthly |
| [Hostinger](https://www.hostinger.com/web-hosting), **Premium** or higher | Keeps your site online | A few dollars a month. Check the price it renews at |

ContentFlurry, the program your site runs on, is free.

## 1. Get the Claude app

1. Open [claude.com/download](https://claude.com/download) and download the app for your computer.
2. Open the file you downloaded and follow its steps.
3. Open Claude and sign in, or make an account. Choose the **Pro** plan if you don't have one.

## 2. Install Node.js

Your site needs this free program to run. You install it once and never have to open it.

1. Open [nodejs.org/en/download](https://nodejs.org/en/download) and get the **installer** for your computer. If you can choose a version, pick the one marked **LTS**.
2. Open the file, and press **Continue** or **Next** until it's done.
3. Quit Claude completely and open it again, so it notices.

## 3. Get your address and hosting

Hosting is a computer that's always on, so people can visit your site at any time.

1. Choose a plan at [Hostinger](https://www.hostinger.com/web-hosting) and make an account.
2. Pick your site's address, such as `annas-garden.com`. Most yearly plans include one for the first year. Choose one you'll keep, because changing it later takes extra work.
3. If Hostinger offers to build a website or install WordPress, skip that. Claude does this part.

## 4. Let Claude use your Hostinger account

1. Open [Claude's connectors](https://claude.ai/customize/connectors) in your browser, and sign in with the same Claude account.
2. Press **+**, search for **Hostinger** and choose **Connect**.
3. Sign in to Hostinger when it asks, and allow it.

You never have to give Claude your password.

## 5. Tell Claude what you want

1. In the Claude app, open the **Code** tab.
2. Next to the message box, choose **Local**. Then choose **Open folder**, make a new folder called `my-site` in your Documents, and open it.
3. Copy this whole message into the box, change the four lines in the middle to fit you, and send it:

> Please build me a website with ContentFlurry in this folder. I don't know how to code, so do all the technical work yourself and explain things in plain words.
>
> First download https://contentflurry.com/docs/for-ai-agents.md, read all of it, and follow it.
>
> - My site is about: my vegetable garden
> - It's for: beginners who want to grow food at home
> - Pages I'd like: a home page, a blog, about me, and a contact form
> - I'd like it to look: calm and green, with big photos
>
> Ask me anything you need to know first, one question at a time. Then build it on this computer and show it to me. Don't put it online until I say so.

Claude asks before it does things on your computer. Read what it says, and choose **Allow** if it's part of building your site. If you're not sure, ask: “What does this do, and is it safe?”

## 6. Look at it, and ask for changes

Claude shows you your site next to the conversation. Say what you'd change, the way you'd tell a person:

- “Make the text bigger and the green darker.”
- “Here's a photo of me. Put it on the About page.”
- “Add a page with my recipes, where each one says how long it takes.”
- “Let people sign up for a class, with room for 12.”
- “Copy the posts from my old WordPress site.”

You can't break anything by asking. If you don't like a change, say “undo that”.

## 7. Put it online

When you're happy with it, send this with your own address:

> Put my site online at annas-garden.com on my Hostinger account. Tell me before you change anything there that already exists.

This takes a few minutes. Claude may ask to turn on **SSH access** in your Hostinger account. That lets it finish the setup, so you can say yes.

At the end you get a link. **Open it within ten minutes** and choose **Add a passkey**. From then on, your fingerprint, face or computer PIN is your key to the site, so there's no password to remember. If the link is too old, ask Claude for a new one.

Your site is live. Send someone the address!

## Every day after that

**To write or change words and pictures,** go to your address with `/admin` after it, such as `annas-garden.com/admin`. [Writing and publishing](/guides/writing-and-publishing) shows how.

**To change how it looks or add something new,** open the same `my-site` folder in Claude's **Code** tab and ask. Look at it first, then say “Put this change online.” Your posts stay as they are.

**Once a month,** open **Site health** in your admin. **Updates** says if there's a new version, and **Backups** has a copy of your site from each day. [Keep one somewhere else too](/guides/backups#keep-a-copy-off-the-server).

## Do I need GitHub?

No. Claude sends your site to Hostinger directly.

[GitHub](https://github.com) is a website that keeps every version of your site's design, which is handy if your computer breaks. You can add it at any time. [Make a free account](https://github.com/signup), then ask:

> Keep a copy of my site's folder in a private GitHub repository. Set up what you need, and tell me when I have to sign in or click something. Check that the data folder and any keys are left out.

GitLab works the same way. Use its name instead.

## If you get stuck

Tell Claude what you see, or paste a picture of your screen. That works for almost everything.

| What happens | What to do |
|---|---|
| There's no **Code** tab | Update the app, and check that your plan is Pro or higher |
| Claude says Node.js is missing | Do step 2, then quit Claude and open it again |
| Claude can't see Hostinger | Press **+** next to the message box, choose **Connectors** and turn Hostinger on. Then start a new conversation in the same folder |
| Hostinger says your plan can't do something | Ask Claude which plan can. You choose whether to pay for it |
| Your address shows an empty or old page | A new address can take up to a day to work everywhere |
| You closed everything | Open the Code tab and the same folder, and say “Let's go on with my website” |

## Staying safe

- **Never type a password or card number in a conversation with Claude.** It doesn't need them.
- **Say no if something would be deleted or paid for**, unless you asked for it.
- ContentFlurry is young. It's fine for a blog or a small site. Don't use it yet for things that must stay secret, such as medical records.
