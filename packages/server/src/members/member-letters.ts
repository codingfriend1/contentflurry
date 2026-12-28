import { codeMinutes } from "@contentflurry/authentication";
import type { MemberMail } from "@contentflurry/core";
import type { Letter } from "../background/mail.ts";

/** What a letter needs to know about the site it's from. */
interface LetterSite {
  name: string;
  url: string;
  /** Where replies go, if not to the address it's sent from. */
  replyTo?: string;
  /** How long a request for help waits. */
  waitDays: number;
  /** The address that asks for help with a lost passkey. */
  helpUrl(memberId: string): string;
  /** The address that stops emails about answers. */
  stopUrl(memberId: string): string;
}

const when = (iso: string) =>
  `${new Date(iso).toLocaleString("en", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })} UTC`;
export const daysText = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The wording of every email to a member. Each says what happened, and what to do if it wasn't them. */
export function memberLetter(mail: MemberMail, site: LetterSite): Letter {
  const { name } = site;
  const { data } = mail;
  const account = { label: "Open your account", url: `${site.url}/account` };
  const signIn = { label: "Sign in", url: `${site.url}/account/sign-in` };
  const ignore = "If you didn't ask for this, you can ignore it.";
  const valid = `It works for ${codeMinutes} minutes, in the browser you asked from. Never share it: nobody from ${name} will ask for it.`;
  const wasYou = "If this was you, there's nothing to do.";
  const reply = "reply to this email right away";

  const parts = (): Pick<Letter, "subject" | "paragraphs" | "link" | "stop"> => {
    switch (mail.kind) {
      case "code":
        return {
          subject: `Sign in to ${name}`,
          paragraphs: [
            `Your sign-in code is ${data.code}`,
            `Type it in where you asked for it, or use the button below, on any device. Both work for ${codeMinutes} minutes, and only once. Never share this email: nobody from ${name} will ask for it.`,
            ignore,
          ],
          link: {
            label: "Sign in",
            url: `${site.url}/account/link?${new URLSearchParams({ token: data.link ?? "", next: data.next ?? "" })}`,
          },
        };
      case "signIn":
        return {
          subject: `Sign in to ${name}`,
          paragraphs: [
            `Here's a link that signs you in to your ${name} account. It works for ${codeMinutes} minutes, and only once. Never share this email: nobody from ${name} will ask for it.`,
            "If you didn't ask us for help signing in, you can ignore it.",
          ],
          link: {
            label: "Sign in",
            url: `${site.url}/account/link?${new URLSearchParams({ token: data.link ?? "" })}`,
          },
        };
      case "confirm":
        return {
          subject: `Confirm it's you on ${name}`,
          paragraphs: [
            `Your code is ${data.code}`,
            valid,
            "If you didn't ask for this, someone is signed in to your account. Sign in, then choose “Sign out everywhere else”.",
          ],
          link: signIn,
        };
      case "newAddress":
        return {
          subject: `Confirm your new address for ${name}`,
          paragraphs: [
            `Your code is ${data.code}`,
            `Type it in to use this address for your ${name} account. ${valid}`,
            ignore,
          ],
        };
      case "addressTaken":
        return {
          subject: `Your ${name} account`,
          paragraphs: [
            `Someone tried to move another ${name} account to this address. You already have an account with it, so nothing was changed.`,
            "If that was you, sign in with this address instead.",
          ],
          link: signIn,
        };
      case "noAccount":
        return {
          subject: `Signing in to ${name}`,
          paragraphs: [
            `Someone asked to sign in to ${name} with this address, but there's no account for it. Accounts here are only for people who have been added.`,
            "If you have another address, try that one. If you should have an account, reply to this email to ask for one.",
            ignore,
          ],
        };
      case "banned":
        return {
          subject: `Signing in to ${name}`,
          paragraphs: [
            `Someone asked to sign in to ${name} with this address, but your account there is banned, so it can't be used.`,
            "If you think that's a mistake, reply to this email.",
          ],
        };
      case "help":
        return {
          subject: `Signing in to ${name}`,
          paragraphs: [
            `Someone asked to sign in to your ${name} account by email. You turned that off, so only your passkey can sign you in.`,
            `Lost your passkey? Use the button below within a day, or reply to this email and say you need help getting back in. To keep your account safe, we wait ${daysText(site.waitDays)} and check that it's really you before turning it back on.`,
            "If you didn't ask for this, you can ignore it. Your account is still safe.",
          ],
          link: { label: "I lost my passkey", url: site.helpUrl(data.memberId ?? "") },
        };
      case "added":
        return {
          subject: `You can now sign in to ${name}`,
          paragraphs: [
            `You've been given an account on ${name}, so you can see what's only for members.`,
            "Sign in with this email address. We'll email you a code and a link, and you never need a password.",
            "If you don't want an account, ignore this. It's deleted after 30 days if you never sign in.",
          ],
          link: signIn,
        };
      case "passkeyAdded":
        return {
          subject: `A passkey was added to your ${name} account`,
          paragraphs: [
            `A new passkey can now sign in to your ${name} account.`,
            `${wasYou} If it wasn't, open your account, remove the passkey, and choose “Sign out everywhere else”.`,
          ],
          link: account,
        };
      case "passkeyRemoved":
        return {
          subject: `A passkey was removed from your ${name} account`,
          paragraphs: [
            `One of your passkeys can no longer sign in to your ${name} account.`,
            `${wasYou} If it wasn't, open your account, check your passkeys, and choose “Sign out everywhere else”.`,
          ],
          link: account,
        };
      case "passkeysRemovedByStaff":
        return {
          subject: `A passkey was removed from your ${name} account`,
          paragraphs: [
            `Someone who looks after ${name} removed a passkey from your account and signed you out everywhere. This is usually done when a device is lost.`,
            `If you didn't expect this, ${reply}.`,
          ],
          link: signIn,
        };
      case "addressChanged":
        return {
          subject: `Your ${name} account has a new email address`,
          paragraphs: [
            `The email address for your ${name} account was changed to ${data.newAddress}. This address no longer works for signing in, and we've deleted it from your account.`,
            `${wasYou} If it wasn't, ${reply}.`,
          ],
        };
      case "emailOff":
        return {
          subject: `Signing in by email is off for your ${name} account`,
          paragraphs: [
            `Only your passkeys can sign in to your ${name} account now. An email to this address can't.`,
            `If you lose your passkeys, ask to sign in by email as usual: the one you get tells you how to get help. It takes at least ${daysText(site.waitDays)}, so consider adding a second passkey.`,
            `If you didn't do this, ${reply}.`,
          ],
          link: account,
        };
      case "emailOn":
        return {
          subject: `Signing in by email is on for your ${name} account`,
          paragraphs: [
            `Emails to this address can sign you in to your ${name} account again.`,
            `${wasYou} If it wasn't, sign in with your passkey and turn it off.`,
          ],
          link: account,
        };
      case "helpAsked":
        return {
          subject: `A request to get back in to your ${name} account`,
          paragraphs: [
            data.byStaff
              ? `Someone who looks after ${name} has started helping you back in to your account, because you lost your passkey.`
              : `Someone said they lost the passkey for your ${name} account and asked for help getting back in.`,
            `From ${when(data.readyAt ?? "")}, the people who look after ${name} can turn signing in by email back on. They may ask you something first, to check that it's you. You'll get an email either way.`,
            "If you didn't ask for this, sign in with your passkey now. That stops the request.",
          ],
          link: signIn,
        };
      case "helpCancelled":
        return {
          subject: `The request to get back in to your ${name} account was stopped`,
          paragraphs: [
            "You signed in or said the request wasn't yours, so it was stopped. Signing in by email stays off, and only your passkeys can sign in.",
            "If you didn't make that request, someone can read your email. Change the password for your mailbox.",
          ],
        };
      case "helpAccepted":
        return {
          subject: `You can sign in to ${name} again`,
          paragraphs: [
            "We turned signing in by email back on for your account, and signed you out everywhere. Sign in with your email address.",
            "Once you're in, remove the passkey you lost, and add a new one.",
            `If you didn't ask for this, ${reply}.`,
          ],
          link: signIn,
        };
      case "helpRefused":
        return {
          subject: `About your request to get back in to ${name}`,
          paragraphs: [
            "We couldn't confirm that the request came from you, so signing in by email stays off. Your passkeys still work.",
            "If it was you, reply to this email and tell us more.",
          ],
        };
      case "signedOutByStaff":
        return {
          subject: `You were signed out of ${name}`,
          paragraphs: [
            `Someone who looks after ${name} signed you out on every device. You can sign in again as usual.`,
            "If you didn't expect this, reply to this email.",
          ],
          link: signIn,
        };
      case "bannedNow":
        return {
          subject: `Your ${name} account was banned`,
          paragraphs: [
            `Someone who looks after ${name} banned your account. You've been signed out and can't sign in.`,
            "If you think that's a mistake, or you want your data or your account deleted, reply to this email.",
          ],
        };
      case "unbanned":
        return {
          subject: `You can use your ${name} account again`,
          paragraphs: [`Your ${name} account is no longer banned. You can sign in as usual.`],
          link: signIn,
        };
      case "deleted":
        return {
          subject: `Your ${name} account was deleted`,
          paragraphs: [
            `Your ${name} account is gone, along with your passkeys and sign-ins. This is the last email you'll get about it.`,
            `If you didn't do this, ${reply}.`,
          ],
        };
      case "answered":
        return {
          subject: `${data.name || "Someone"} answered your comment on “${data.title}”`,
          paragraphs: [
            `${data.name || "Someone"} answered the comment you wrote on “${data.title}” on ${name}.`,
          ],
          link: { label: "Read the answer", url: `${site.url}${data.path}` },
          stop: { label: "Stop emails about answers", url: site.stopUrl(data.memberId ?? "") },
        };
      case "deletedByStaff":
        return {
          subject: `Your ${name} account was deleted`,
          paragraphs: [
            `Someone who looks after ${name} deleted your account, along with your passkeys and sign-ins.`,
            "If you didn't expect this, reply to this email.",
          ],
        };
    }
  };
  return { to: mail.to, ...(site.replyTo ? { replyTo: site.replyTo } : {}), ...parts() };
}
