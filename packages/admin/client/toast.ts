// A short confirmation that fades, instead of a page that silently reloads. The server adds
// ?done=<what> to the address it sends you back to; this shows it once and tidies the address.
const messages: Record<string, string> = {
  saved: "Draft saved",
  published: "Published",
  unpublished: "Unpublished",
  "for-members": "Only members can open this now",
  "for-team": "Only your team can open this now",
  "for-everyone": "Everyone can open this now",
  "public-name": "Saved. It can take a moment to show on your site",
  "subscribers-on": "Subscribers are on",
  "subscribers-off": "Subscribers are off. The list is kept",
  "subscribers-added": "Your list is up to date",
  "subscriber-removed": "Taken off the list",
  "mailing-on": "Subscribers will get an email about this",
  "mailing-off": "Subscribers won't get an email about this",
  "comments-on": "Comments are on",
  "comments-off": "Comments are off",
  "comments-open": "This page takes comments now",
  "comments-closed": "No new comments on this page",
  "addresses-forgotten": "The addresses are gone. The comments are still there",
  "comment-approved": "Approved. It's on your site",
  "comment-removed": "Removed. It's under Removed if you change your mind",
  "comment-restored": "It's back on your site",
  "comment-replied": "Your reply is on your site",
  "comments-gone": "All their comments were removed",
  scheduled: "Scheduled",
  unscheduled: "Schedule cancelled",
  discarded: "Changes discarded",
  restored: "Version restored",
  trashed: "Moved to the trash. It's under Content, Trash",
  untrashed: "Brought back as a draft",
  purged: "Deleted forever",
  tryingAgain: "Trying again now",
  dismissed: "Dismissed",
  imageReplaced: "Replaced everywhere",
  imageTrashed: "Moved to the trash. It's under Content, Trash",
  imagesTrashed: "Moved to the trash. They're under Content, Trash",
  imagesMoved: "Moved to the folder",
  imagesOut: "Taken out of the folder",
  pickSome: "Choose some images first",
  imagesTagged: "Tag added",
  imagesUntagged: "Tag taken off",
  imageBack: "Brought back",
  pickImage: "Choose the new image first",
  viewSaved: "View saved. It's above the list",
  viewRemoved: "View removed",
  bulk: "Done",
  quickWaiting: "Saved. It isn't live yet, like its other changes",
  bulkWaiting: "Done. Some live items have changes to publish",
  updated: "Saved",
  invited: "Invite link created",
  role: "Role changed",
  removed: "Removed",
  paused: "Paused, and signed out everywhere",
  unpaused: "They can sign in again",
  signedout: "Signed out everywhere",
  backup: "Backup made",
  "activity-accepted": "Checked from here on",
  "errors-cleared": "Errors cleared",
  theme: "Theme switched",
  "theme-updated": "Your theme is updated",
  "person-erased": "Their data was erased",
  memberadded: "Added. We're emailing them",
  memberdeleted: "Account deleted",
  banned: "Banned, and signed out everywhere",
  unbanned: "They can sign in again",
  helpstarted: "Started. We're emailing them",
  signinsent: "We're emailing them a way to sign in",
  helpaccepted: "They can sign in with codes again",
  helprefused: "Refused. We're emailing them",
  erased: "Theme settings erased",
  reset: "Back to the theme's defaults. Publish to use them on your site.",
};

export const toast = (text: string, kind: "ok" | "error" = "ok") => {
  let stack = document.querySelector<HTMLElement>(".toasts");
  if (!stack) {
    stack = Object.assign(document.createElement("div"), { className: "toasts" });
    stack.setAttribute("role", "status");
    stack.setAttribute("aria-live", "polite");
    document.body.append(stack);
  }
  const item = Object.assign(document.createElement("div"), {
    className: `toast ${kind}`,
    textContent: text,
  });
  stack.append(item);
  setTimeout(() => {
    item.classList.add("leaving");
    item.addEventListener("animationend", () => item.remove(), { once: true });
  }, 2600);
};

export const showDone = () => {
  const url = new URL(location.href);
  const done = url.searchParams.get("done");
  if (!done) return;
  url.searchParams.delete("done");
  history.replaceState(history.state, "", url);
  const text = messages[done];
  if (text) toast(text);
};
