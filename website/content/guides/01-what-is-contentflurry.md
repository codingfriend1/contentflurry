---
title: What is ContentFlurry?
section: Introduction
order: 1
summary: An open-source alternative to WordPress, built for sites that people and AI work on together.
---
ContentFlurry is a publishing platform you install and own, like WordPress. You write posts and pages in a calm admin, pick a theme, add plugins, and publish to your own address. It's open source, and it runs on one small server or straight from the Claude desktop app.

What's different is underneath.

## Structured content

A post isn't a blob of HTML. Every type of content (posts, pages, categories, or your own types like *events* or *recipes*) has named fields, and rich text is stored as structured data. That makes content easy to move, search, translate and change safely, by people and by AI.

## Nothing goes live by accident

Editing a live page creates a draft. You preview the draft on your real site, then publish it, schedule it for later, or throw it away. The last 30 versions are kept, so you can compare and restore them.

## AI that proposes

Claude connects to your site as its own account, with its own permissions. By default it can read your content and write drafts, and you publish. What it does is in the activity log, and you can bring earlier versions back.

## Plugins and themes in a sandbox

Plugins and themes run inside a WebAssembly sandbox with no access to your files, network or passwords. A plugin asks for permissions in plain words (for example "read your published posts"), and nothing runs until you approve them.

## Yours, and portable

Your whole site is one folder: a settings file, a SQLite database and your images. Back it up by copying the folder. Move in from WordPress with the importer, and export your site as plain files whenever you like.

> ContentFlurry is an early build. It's ready to try and to contribute to, but not yet for important production sites. It comes [as is](/disclaimer), without warranty.
