---
title: Your own site, built by Claude
section: Getting started
order: 1
summary: No code and no experience needed. You describe the site, Claude builds it, and Hostinger puts it online.
---
You don't need to know how websites work. You'll set up three things once, then paste one message, and Claude does the technical part. Take it one step at a time. Your site stays on your computer until step 6.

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

## 2. Get hosting and an address

Hosting is a computer that's always on, so people can visit your site at any time. The address, such as `annas-garden.com`, is called a **domain**.

1. Open [Hostinger's plans](https://www.hostinger.com/web-hosting), choose **Premium** or higher for 12 months or longer, and make an account. That includes a domain for the first year.
2. In Hostinger, open **Home**. Under **Get your business up and running**, open the free domain and choose **Claim**, then **Register a new domain**.
3. Type the address you'd like. If it's taken, try another ending or add a word. Check the spelling, since you can't change it afterwards, and choose **Claim domain**.
4. Hostinger sends you an email. **Press the link in it.** If you don't within 15 days, your address stops working.
5. If Hostinger offers to build a website or install WordPress, skip that. Claude does this part.

A short name that's easy to say out loud is best. After the first year you pay for the domain each year, so look at that price too.

**Would you rather pay by the month?** That has no free domain. Look for one in [Hostinger's domain search](https://www.hostinger.com/domain-name-search) and buy it there:

![Hostinger's domain search, with annas-garden.com typed in the box. The purple arrow beside it starts the search.](../images/find-a-domain.png)

**Do you have a domain from another company?** Keep it. When you put your site online, Claude helps you [point it to Hostinger](https://www.hostinger.com/support/1863967-how-to-point-a-domain-to-hostinger/).

**Not sure about a name yet?** Go on without one. Claude can use a free address from Hostinger. Choose your real one before many people know your site, because moving it takes extra work.

## 3. Connect Claude to Hostinger

This lets Claude put your site online for you. You never have to give it your password.

1. Open [Claude's connectors](https://claude.ai/customize/connectors) in your browser, and sign in with the same Claude account.
2. Press **+**, search for **Hostinger** and choose **Connect**.
3. Hostinger's own page opens. Sign in there and allow it.
4. Back in Claude, Hostinger now says it's connected.

To take this away later, open the same page and disconnect it.

## 4. Tell Claude what you want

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

Claude first gets the free programs it needs, so there's nothing else for you to install. This takes a few minutes.

It asks before it does things on your computer. Read what it says, and choose **Allow** if it's part of building your site. If you're not sure, ask: “What does this do, and is it safe?”

## 5. Look at it, and ask for changes

Claude shows you your site next to the conversation, or in your browser. It could look like this one, which Claude made by following these steps:

![A finished site called Anna's Garden, with a menu and three posts that each have a drawing.](../images/your-site.png)

Say what you'd change, the way you'd tell a person:

- “Make the text bigger and the green darker.”
- “Here's a photo of me. Put it on the About page.”
- “Add a page with my recipes, where each one says how long it takes.”
- “Let people sign up for a class, with room for 12.”
- “Copy the posts from my old WordPress site.”

If you don't like a change, say “undo that”.

## 6. Put it online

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
| Claude can't get Node.js, a free program your site needs | Get the **LTS** installer at [nodejs.org](https://nodejs.org/en/download), open it and press **Continue** until it's done. Then quit Claude and open it again |
| Claude can't see Hostinger | Press **+** next to the message box, choose **Connectors** and turn Hostinger on. Then start a new conversation in the same folder |
| Hostinger says your plan can't do something | Ask Claude which plan can. You choose whether to pay for it |
| Your address shows an empty or old page | A new address can take up to a day to work everywhere. Check that you pressed the link in Hostinger's email |
| You closed everything | Open the Code tab and the same folder, and say “Let's go on with my website” |

## Staying safe

- **Never type a password or card number in a conversation with Claude.** It doesn't need them.
- **Say no if something would be deleted or paid for**, unless you asked for it.
- **Check what Claude made** before you put it online. It can make mistakes, and it's your site.
- **ContentFlurry is young**, and comes [as is](/disclaimer), without warranty. Don't use it yet for things that must stay secret, such as medical records, or for a site you couldn't afford to lose.
