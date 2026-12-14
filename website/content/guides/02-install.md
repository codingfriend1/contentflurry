---
title: Install
section: Get started
order: 2
summary: Get ContentFlurry running on your computer in a few minutes.
---
## What you need

- **Node.js 24.11 or newer.** Check with `node --version`. Get it from nodejs.org, or with a version manager like `nvm` or `fnm`.
- **pnpm**, the package manager ContentFlurry uses. Turn it on with `corepack enable`, which comes with Node.js.
- **git**, to download the code.

## Download and install

```bash
git clone https://github.com/codingfriend1/contentflurry.git
cd contentflurry
pnpm i
```

## Check everything works

```bash
pnpm contentflurry doctor packages/testing/fixtures/basic-site
```

`doctor` checks your Node.js version, the site's settings file, the environment and the data folder, and tells you how to fix anything it finds.

## Start the example site

```bash
pnpm dev
```

Open http://localhost:4321 to see the site. The terminal also prints a one-time link to the admin: open it to sign in as the owner. The first time, you're asked to add a passkey (Face ID, Touch ID, Windows Hello or a phone), so next time you sign in without the terminal.

Next: [create your own site](/guides/your-first-site).
