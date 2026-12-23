import { Images } from "../images/images.ts";
import { ShownImages } from "../images/shown-images.ts";
import { Documents } from "./documents.ts";
import { trashCutoff, trashJob } from "./helpers.ts";

/** The image library, which changes pages too, and emptying the trash of both. */
export abstract class ImageLayer extends Documents {
  readonly images = new Images({
    ...this.context(),
    dir: this.mediaDir,
    shown: new ShownImages({
      ...this.context(),
      version: () => `${this.dataVersion()}:${this.changes}`,
      isCollected: (type) => this.collectedTypes.has(type),
      withoutSensitive: (type, data) =>
        this.sensitiveIn(type).length
          ? JSON.stringify(this.withoutSensitive(type, JSON.parse(data)))
          : data,
    }),
    forgetShown: () => void this.changes++,
    changed: (tags) => this.emitTags(tags),
    notify: (event, about) => this.notify(event, about),
    holds: (...asked) => this.holds(...asked),
    may: (...asked) => this.may(...asked),
    confirmBefore: (...steps) => this.confirmBefore(...steps),
    row: (id) => this.row(id),
    versionData: (version) => this.versionData(version),
    titleOf: (type) => this.titleOf(type),
    one: (type) => this.one(type),
    typeDef: (type) => this.typeDef(type),
    checkFull: (type, data) => void this.validate(type, this.known(type, data), "full"),
    updateDraft: (...change) => this.updateDraft(...change),
    publish: (p, id) => this.publish(p, id),
    discardDraft: (p, id) => this.discardDraft(p, id),
  });

  /** Delete what has been in the trash for `trashDays`. Returns how many went. */
  pruneTrash(): number {
    // Removed comments go on their own (`comments.prune`).
    const rows = this.db.documents
      .find({ deletedAt: { $lt: trashCutoff(this.now()) }, type: { $ne: "comments" } })
      .all();
    if (rows.length) this.purgeRows(trashJob, rows);
    return rows.length + this.images.pruneTrash();
  }
}
