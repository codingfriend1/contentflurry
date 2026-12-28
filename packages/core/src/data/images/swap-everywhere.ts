import type { Principal } from "../../access/principal.ts";
import type { Operation } from "../../access/role.ts";
import { textOf } from "../../content/search.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { namesImage, swapImage } from "../../media/swap.ts";
import type { Data, DocRow, ImageSwap, Media } from "../broker/types.ts";
import type { BrokerHost } from "../host.ts";
import { isPicture } from "./file-kinds.ts";
import type { ShownImages } from "./shown-images.ts";

/** Changing an image in pages takes what changing those pages takes. */
export interface SwapHost extends BrokerHost {
  shown: ShownImages;
  /** An image may be shown in other places than before. */
  forgetShown(): void;
  holds(p: Principal, op: Operation, on: string, row?: DocRow): boolean;
  may(p: Principal, op: Operation, on: { id: string }): boolean;
  confirmBefore(
    p: Principal,
    steps: readonly (readonly [Operation, string])[],
    action: string,
  ): void;
  row(id: string): DocRow;
  versionData(version: string): Data;
  /** The field with an item's title, and what one item is called. */
  titleOf(type: string): string;
  one(type: string): string;
  typeDef(type: string): { fields: object };
  /** Refuse what couldn't be published. */
  checkFull(type: string, data: Data): void;
  updateDraft(
    p: Principal,
    id: string,
    patch: Data,
    options: { baseVersionId: string; message: string },
  ): unknown;
  publish(p: Principal, id: string): unknown;
  discardDraft(p: Principal, id: string): unknown;
}

/**
 * Put another image in this one's place everywhere, or take it out everywhere (`to` null): in
 * what's live and in drafts. A live page changes straight away, and changes someone hasn't
 * published stay unpublished. Each item is changed with the person's own permissions, so ones
 * they can't change are left and listed, and each keeps its earlier version in its history.
 */
export function swapEverywhere(
  host: SwapHost,
  p: Principal,
  id: string,
  to: string | null,
  byId: (id: string) => Media,
): ImageSwap {
  const action = to ? "replace an image everywhere" : "remove an image everywhere";
  // Like deleting, this reaches many pages at once, so an agent proposes it to a person instead.
  host.allow(p, action);
  const from = byId(id);
  const next = to ? byId(to) : null;
  if (next && (next.id === from.id || next.deletedAt || isPicture(next) !== isPicture(from)))
    throw new ContentFlurryError("CF-MED004");
  const items = host.shown.showing(id).map((item) => host.row(item));
  const live = items.filter(
    (row) => row.publishedVersionId && namesImage(host.versionData(row.publishedVersionId), id),
  );
  const scheduled = items.filter((row) => host.db.schedules.find({ documentId: row.id }).any());
  // Asked before the first one changes, so it never stops halfway for a passkey.
  host.confirmBefore(
    p,
    [...live, ...scheduled].map((row) => ["publish", row.type] as const),
    action,
  );

  const result: ImageSwap = { changed: 0, live: 0, left: [] };
  const message = next ? `Replaced ${from.filename}` : `Removed ${from.filename}`;
  for (const row of items) {
    const seen = host.holds(p, "see", row.type, row);
    const head = host.versionData((row.draftVersionId ?? row.publishedVersionId) as string);
    const leave = (why: string) =>
      result.left.push({
        id: seen ? row.id : null,
        title: seen
          ? textOf(head[host.titleOf(row.type)] ?? head.title ?? head.name) || "(untitled)"
          : `A ${host.one(row.type)} you can't open`,
        why,
      });
    const isLive = live.includes(row);
    if (!host.may(p, "write", { id: row.id })) leave("Your role can't change it.");
    else if (isLive && !host.may(p, "publish", { id: row.id }))
      leave(
        "It's live, and you can't publish it, or someone's changes to it are waiting for review.",
      );
    // Their change would cancel the schedule.
    else if (scheduled.includes(row) && !host.holds(p, "publish", row.type, row))
      leave("It's scheduled to publish, and you can't publish it.");
    else {
      try {
        if (isLive) swapLive(host, p, row, head, from, next, message);
        else rewrite(host, p, row.id, withoutImage(head, from, next), message);
        result.changed++;
        if (isLive) result.live++;
      } catch (err) {
        if (!(err instanceof ContentFlurryError)) throw err;
        leave(`${err.message} ${err.fix}`);
      }
    }
  }
  // Old addresses that led to the picture, such as ones from WordPress, lead to the new one.
  if (next && !result.left.length && host.holds(p, "create", "redirects"))
    host.db
      .prepare("UPDATE redirects SET to_path = ? WHERE to_path LIKE ?")
      .run(next.url, `/media/${from.id}/%`);
  host.change(() =>
    host.audit(
      p,
      next ? "media.replace" : "media.remove",
      id,
      `${message}${next ? ` with ${next.filename}` : ""} in ${result.changed} of ${items.length} places`,
    ),
  );
  host.forgetShown();
  return result;
}

function withoutImage(data: Data, from: Media, to: Media | null): Data {
  const next = swapImage(data, from, to);
  if (namesImage(next, from.id)) throw new ContentFlurryError("CF-MED005");
  return next;
}

/** Save `data` as the draft, sending only what differs, so a limited role is asked only about that. */
function rewrite(host: SwapHost, p: Principal, id: string, data: Data, message: string): void {
  const row = host.row(id);
  const head = (row.draftVersionId ?? row.publishedVersionId) as string;
  const now = host.versionData(head);
  const patch: Data = {};
  for (const key of Object.keys(host.typeDef(row.type).fields))
    if (JSON.stringify(now[key]) !== JSON.stringify(data[key])) patch[key] = data[key] ?? null;
  host.updateDraft(p, id, patch, { baseVersionId: head, message });
}

/** Change what's live without publishing a draft that's waiting beside it. */
function swapLive(
  host: SwapHost,
  p: Principal,
  row: DocRow,
  draft: Data,
  from: Media,
  to: Media | null,
  message: string,
): void {
  const waiting = Boolean(row.draftVersionId);
  const live = withoutImage(host.versionData(row.publishedVersionId as string), from, to);
  const later = waiting ? withoutImage(draft, from, to) : null;
  // Found out before anything is saved, such as a kind of page that has to have a picture.
  host.checkFull(row.type, live);
  rewrite(host, p, row.id, live, message);
  try {
    host.publish(p, row.id);
  } catch (err) {
    if (waiting) rewrite(host, p, row.id, draft, "Put back");
    else host.discardDraft(p, row.id);
    throw err;
  }
  if (later) rewrite(host, p, row.id, later, message);
}
