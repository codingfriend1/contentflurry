import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { KeptAbout } from "../about-people.ts";
import type { Comments } from "../comments/comments.ts";
import type { Groups, InGroup } from "../groups.ts";
import type { BrokerHost } from "../host.ts";
import type { Insights } from "../insights.ts";
import type { Users } from "../users.ts";

/** How recently a member must have proved who they are before changing how they sign in. */
export const memberConfirmMinutes = 10;
/** Someone who was added but never signed in is forgotten after this long. */
export const unjoinedDays = 30;
export const helpWaitChoices = [1, 3, 7, 14] as const;
export const maxPasskeys = 20;

export interface MemberSettings {
  /** Who can become a member: anyone with an email address, or only people who are added. */
  join: "anyone" | "added";
  /** Where replies to members' emails go. Empty: the address the site sends from. */
  helpAddress: string;
  /** How long a request for help with a lost passkey waits before it can be accepted. */
  waitDays: number;
}

export interface Member {
  id: string;
  email: string;
  /** Whether an email to their address can sign them in. */
  byEmail: boolean;
  /** Whether they hear by email when someone answers their comment. */
  answers: boolean;
  addedAt: string;
  /** Null until they first sign in. */
  joinedAt: string | null;
  bannedAt: string | null;
  passkeys: number;
  /** An open request for help with a lost passkey. */
  help: { askedAt: string; readyAt: string; byMember: boolean } | null;
  /** The last time they were here, as far as their open sign-ins show. */
  lastSeenAt: string | null;
}

export interface MemberSession {
  member: Member;
  /** The groups they are in now, for the pages kept for them. */
  groups: string[];
  /** Whether they proved who they are in the last few minutes. */
  fresh: boolean;
  /** Names the session without giving away its token, for checking forms. */
  name: string;
}

/** What an email to a member says. The words are written when it's sent. */
export type MemberMailKind =
  | "code"
  | "signIn"
  | "confirm"
  | "newAddress"
  | "addressTaken"
  | "noAccount"
  | "banned"
  | "help"
  | "added"
  | "passkeyAdded"
  | "passkeyRemoved"
  | "passkeysRemovedByStaff"
  | "addressChanged"
  | "emailOff"
  | "emailOn"
  | "helpAsked"
  | "helpCancelled"
  | "helpAccepted"
  | "helpRefused"
  | "signedOutByStaff"
  | "bannedNow"
  | "unbanned"
  | "deleted"
  | "deletedByStaff"
  | "answered";

export interface MemberMail {
  to: string;
  kind: MemberMailKind;
  data: {
    code?: string;
    /** The secret in the link that signs them in, and the page to go on to. */
    link?: string;
    next?: string;
    memberId?: string;
    newAddress?: string;
    readyAt?: string;
    byStaff?: boolean;
    /** Who answered their comment, if they gave a name, and on which page. */
    name?: string;
    title?: string;
    path?: string;
  };
}

/** A notice waiting to go out. */
export interface WaitingMemberMail extends MemberMail {
  id: string;
}

export interface MemberExport {
  exportedAt: string;
  account: {
    id: string;
    email: string;
    signInByEmail: boolean;
    addedAt: string;
    joinedAt: string | null;
    bannedAt: string | null;
  };
  passkeys: { name: string; createdAt: string; lastUsedAt: string | null }[];
  signIns: { device: string; createdAt: string; lastSeenAt: string; expiresAt: string }[];
  helpRequest: { askedAt: string; readyAt: string } | null;
  comments: { at: string; name: string; text: string; status: string; page: string }[];
  /** What they pressed, such as a heart, where only members can. */
  events: ReturnType<Insights["ofMember"]>;
  /** What plugins and the site keep about them, such as orders, with what each says. */
  kept: KeptAbout[];
  groups: InGroup[];
  kinds: ReturnType<Users["of"]>;
  activity: { at: string; summary: string }[];
}

export interface SignedIn {
  session: string;
  member: Member;
  isNew: boolean;
}

/** What members need from the broker besides. */
export interface MemberHost extends BrokerHost {
  record(event: {
    action: string;
    summary: string;
    principalId?: string;
    target?: string;
    ip?: string;
  }): void;
  tellOwner(message: { subject: string; text: string; path: string }): void;
  mailIsOn(): boolean;
  /** What members wrote under pages. */
  comments(): Comments;
  groups(): Groups;
  insights(): Insights;
  users(): Users;
  /** Items about whoever has this address, such as their orders (D-211). */
  keptAbout(email: string): KeptAbout[];
  /** Remove them. */
  forgetAbout(email: string): void;
  /** Members were turned on or off, so pages that offer signing in have to be drawn again. */
  changed(): void;
}

/** How members are named in the activity log. Never by their address, which the log would outlive. */
export const memberPrefix = "member:";

export const refused = (reason: string) => new ContentFlurryError("CF-MEM009", { reason });
