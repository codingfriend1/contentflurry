import type { Principal } from "../../access/principal.ts";
import { purgeDocuments, scrubPerson } from "../erase.ts";
import { removeImageFiles, unusedImagesBy } from "../images/images.ts";
import { Staff } from "../staff/staff.ts";
import { ImageLayer } from "./images.ts";

/** Staff, with what they made here, which needs the layers under this one. */
export abstract class Leaving extends ImageLayer {
  /** The people who run the site. */
  readonly staff = new Staff({
    ...this.staffHost(),
    keepActivityDays: this.keepActivityDays,
    mayPlugin: (p, verb) => this.mayPlugin(p, verb),
    emailOwner: (p, { subject, text }) => this.mailFromPlugin(p, subject, text),
    emailEach: (p, people, message) => this.mailEach(p, people, message),
    readable: (p, item, version) =>
      this.visible(this.fieldsOf(p, item).read, this.versionData(version)),
    titleIn: (version, type) => {
      const data = this.versionData(version);
      return String(data[this.types[type]?.titleField ?? "title"] ?? data.name ?? type);
    },
    whereUsed: (id) => this.whereUsed(id),
    unusedImagesOf: (person) => unusedImagesBy(this.db, person),
    removeImageFiles: (ids) => removeImageFiles(this.mediaDir, ids),
    itemChanged: (type, id) => this.emit(type, id),
    rewriteLog: (change) => this.activitySeal.rewrite(change),
  });

  /** Refuse a plugin the owner hasn't let read or email staff. */
  protected abstract mayPlugin(p: Principal, verb: "read" | "email"): void;

  /** A restored backup can be older than an erasure, so every erasure is applied again. */
  protected repeatErasures(): void {
    const rows = this.db.erasures.all();
    for (const r of rows) {
      const images = r.media;
      this.tx(() => {
        purgeDocuments(this.db, r.documents);
        for (const m of images) this.db.media.find({ id: m }).remove();
        this.activitySeal.rewrite(() =>
          scrubPerson(this.db, r.principalId, r.placeholder, this.now()),
        );
      });
      removeImageFiles(this.mediaDir, images);
    }
  }
}
