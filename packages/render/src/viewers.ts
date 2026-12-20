import { all, type Principal } from "@contentflurry/core";

/** Shared renders read published content only and carry no user (invariant 4). */
export const renderPrincipal: Principal = {
  id: "system:render",
  kind: "system",
  name: "Page renderer",
  permissions: [
    { can: ["see"], tables: [all], fields: ["all"], whose: "any", if: { published: true } },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
};

/**
 * The same for a signed-in member, who also sees pages only members can open. It says only that
 * someone is a member, never which one, so members share these pages like everyone shares the others.
 */
const memberPrincipal: Principal = {
  id: "system:render-member",
  kind: "system",
  name: "Page renderer for members",
  permissions: [
    { can: ["see"], tables: [all], fields: ["all"], whose: "any", if: { published: true } },
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
  ],
  member: true,
};

/**
 * Who a page is drawn for: false for everyone, or a signed-in member with the groups they are in, such
 * as `["donations:supporters"]`. `true` is a member in no group.
 */
export type DrawnFor = boolean | readonly string[];

/** Members in the same groups share their pages. */
export const viewerOf = (member: DrawnFor): Principal =>
  !member
    ? renderPrincipal
    : member === true || !member.length
      ? memberPrincipal
      : { ...memberPrincipal, groups: member };

export const keyOf = (member: DrawnFor): string =>
  !member ? "guest" : member === true ? "member" : `member:${[...member].sort().join(",")}`;

/** Previews show drafts, so they are never cached and are only reachable with a signed link. */
export const previewPrincipal: Principal = {
  id: "system:preview",
  kind: "system",
  name: "Preview renderer",
  permissions: [{ can: ["see"], tables: [all], fields: ["all"], whose: "any", if: true }],
};
