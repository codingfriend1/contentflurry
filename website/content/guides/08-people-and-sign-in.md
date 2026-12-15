---
title: People and sign-in
section: Use your site
order: 12
summary: Passkeys, invitations, roles and getting back in.
---
## Passkeys, not passwords

People sign in with a passkey: Face ID, Touch ID, Windows Hello, a phone or a security key. There are no passwords to forget or leak, and no email setup is needed. Add a passkey for each device on your account page (click your avatar). Every sign-in checks your face, fingerprint or device PIN as well as the device itself, so a passkey counts as two factors. A security key with no PIN or fingerprint set up won't be accepted.

## Inviting someone

Go to **People**, choose **Invite**, type something that identifies them (a name, username or email; nothing is checked or sent) and pick a role. Copy the one-time link and send it to them however you like. It works once, for 7 days. When they open it, they add a passkey and they're in.

## Roles

| Role | Can |
|---|---|
| Owner | Everything. There's one owner. |
| Admin | Everything except changing the owner; can manage people |
| Editor | Write, edit and publish anyone's content, manage menus and media |
| Author | Write and publish their own content |
| Contributor | Write drafts for someone else to publish |
| Viewer | Read everything, including drafts, without changing anything |

You can change someone's role, sign them out of every device, or remove them. What they wrote stays.

## Lost passkey

- **Someone else:** once you've checked it's really them, an owner or admin opens their entry in **People** and makes a new sign-in link. They add a new passkey and remove the lost one.
- **You, the owner:** run `pnpm contentflurry setup-link ~/my-site` on the computer that runs the site.

There's no public sign-up page, so nobody can claim your site by finding it first.
