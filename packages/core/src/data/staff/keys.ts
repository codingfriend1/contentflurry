import { createHash, randomBytes } from "node:crypto";
import type { Principal } from "../../access/principal.ts";
import type { Can, Operation, DataPermission as Permission } from "../../access/role.ts";
import { isData, published } from "../../access/role.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { type ApiKey, keyIdPrefix, keyPrefix, maxKeyDays, type NewApiKey } from "../api-keys.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type { AccessSummary } from "../broker/types.ts";
import { endKeys } from "../erase.ts";
import { agentRoles } from "./agents.ts";
import { stoppedPerson } from "./checks.ts";
import type { StaffHost } from "./host.ts";

interface KeyHost extends StaffHost {
  accessSummary(p: Principal, choice: { roles: readonly string[] }): AccessSummary;
  /** Whether doing this asks for a passkey, which a key doesn't have. */
  isSensitive(op: Operation, on: string): boolean;
}

// Keys are 256 random bits, so a plain hash is enough: there's nothing to guess, unlike a password.
const hashKey = (token: string) => createHash("sha256").update(`cf-key:${token}`).digest("hex");

/** Keys for outside tools, which work for whoever made them. */
export class Keys {
  private readonly host: KeyHost;

  constructor(host: KeyHost) {
    this.host = host;
  }

  /** Every key, newest first. Only its hash is kept, so a key can't be shown again. */
  find(p: Principal): ApiKey[] {
    this.host.allow(p, { can: "see", table: "people", to: "see the keys of outside tools" });
    const rows = this.host.db.ask<{
      principalId: string;
      hint: string;
      madeBy: string;
      createdAt: string;
      expiresAt: string;
      lastUsedAt: string | null;
      name: string;
      publishes: number;
      maker: string;
      removedAt: string | null;
    }>(`SELECT k.principal_id, k.hint, k.made_by, k.created_at, k.expires_at, k.last_used_at, k.publishes, p.name, m.name AS maker, m.removed_at
         FROM api_keys k JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         ORDER BY k.created_at DESC, k.rowid DESC`);
    return rows.map((r) => ({
      id: r.principalId,
      name: r.name,
      roles: this.host.roleAssignments.by(r.principalId),
      publish: r.publishes === 1,
      madeBy: { id: r.madeBy, name: r.maker },
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      hint: r.hint,
      stopped:
        r.expiresAt <= this.host.now()
          ? "ended"
          : r.removedAt || stoppedPerson(this.host, r.madeBy)
            ? "maker"
            : null,
    }));
  }

  /**
   * Make a key for an outside tool. It works for whoever makes it, so it's only for people, and it
   * asks for their passkey, as giving a person access does. Returns the key, which is shown once.
   */
  create(p: Principal, input: NewApiKey): string {
    this.host.allow(p, {
      can: "write",
      table: "people",
      to: "make a key for an outside tool",
      confirm: true,
    });
    const name = input.name.trim().slice(0, 60);
    const stop = (reason: string) =>
      new ContentFlurryError("CF-API001", { name: name || "(unnamed)", reason });
    if (p.kind !== "user") throw stop("only a person can make one");
    if (!name) throw stop("it needs a name, such as the tool's");
    if (!Number.isInteger(input.days) || input.days < 1 || input.days > maxKeyDays)
      throw stop(`it has to end within ${maxKeyDays} days`);
    const id = `${keyIdPrefix}${uuidv7()}`;
    const token = `${keyPrefix}${randomBytes(32).toString("base64url")}`;
    this.host.change(() => {
      this.host.db.principals.add({ id, kind: "agent", name, createdAt: this.host.now() });
      this.host.roleAssignments.set(id, agentRoles(this.host, input.roles, name));
      this.host.asPerson(p).content.apiKeys.create({
        id: hashKey(token),
        principalId: id,
        hint: token.slice(-4),
        madeBy: p.id,
        createdAt: this.host.now(),
        expiresAt: new Date(Date.parse(this.host.now()) + input.days * 86_400_000).toISOString(),
        publishes: Boolean(input.publish),
      });
      this.host.audit(
        p,
        "key.create",
        id,
        `Made the key ${name} for an outside tool, as ${this.host.roleAssignments.inWords(input.roles, [])}${input.publish ? ", and it can publish" : ""}, for ${input.days} days`,
      );
    });
    return token;
  }

  /** End a key at once. Like other ways to stop trouble, it doesn't ask for a passkey. */
  end(p: Principal, id: string): void {
    this.host.allow(p, { can: "write", table: "people", to: "end an outside tool's key" });
    const key = this.find(p).find((k) => k.id === id);
    if (!key) throw new ContentFlurryError("CF-DOC001", { what: "key", id });
    this.host.change(() => {
      endKeys(this.host.db, [id], this.host.now());
      this.host.audit(p, "key.end", id, `Ended the key ${key.name}`);
    });
  }

  /** Who a key acts as, or null if it's unknown, ended, or its maker can't get in any more. */
  who(token: string): Principal | null {
    if (!token.startsWith(keyPrefix)) return null;
    const row = this.host.db.ask<{ principalId: string; lastUsedAt: string | null }>(
      `SELECT k.principal_id, k.last_used_at FROM api_keys k
         JOIN principals p ON p.id = k.principal_id JOIN principals m ON m.id = k.made_by
         WHERE k.id = ?1 AND k.expires_at > ?2 AND p.removed_at IS NULL AND p.paused_at IS NULL
           AND m.removed_at IS NULL AND m.paused_at IS NULL AND (m.ends_at IS NULL OR m.ends_at > ?2)`,
      hashKey(token),
      this.host.now(),
    )[0];
    if (!row) return null;
    // Like sessions, noted every few minutes at most, so reading doesn't write on every request.
    if (!row.lastUsedAt || Date.parse(this.host.now()) - Date.parse(row.lastUsedAt) > 5 * 60_000)
      this.host
        .asRole("sign-in")
        .content.apiKeys.update({ principalId: row.principalId }, { lastUsedAt: this.host.now() });
    return this.host.principal({ id: row.principalId, kind: "agent", name: "" });
  }

  /** What a key with these choices could do, to look at before it's made. */
  preview(p: Principal, choice: { roles: readonly string[]; publish?: boolean }): AccessSummary {
    const whole = this.host.accessSummary(p, choice);
    // It never deletes, publishes only if that's chosen, and can't confirm with a passkey.
    const left = (p: Permission, table: string): Permission | null => {
      const code = table === "themes" || table === "plugins";
      const publishes = choice.publish && !code && !this.host.isSensitive("publish", table);
      const fields = (p.fields ?? []).filter((name) => name !== published || publishes);
      const can = (p.can as readonly Can[]).filter(
        (word) =>
          word !== "delete" && word !== "share" && (word !== "write" || (fields.length && !code)),
      );
      return can.length ? { ...p, can, tables: [table], fields } : null;
    };
    return {
      ...whole,
      permissions: whole.permissions.flatMap(({ role, permission }) => {
        // A key never uses an ability: those are for people.
        if (!isData(permission)) return [];
        // The ones that stay the same together are still one permission.
        const same = new Map<string, Permission>();
        for (const table of permission.tables) {
          const next = left(permission, table);
          if (!next) continue;
          const key = JSON.stringify([next.can, next.fields]);
          const other = same.get(key);
          same.set(key, other ? { ...other, tables: [...other.tables, table] } : next);
        }
        return [...same.values()].map((one) => ({ role, permission: one }));
      }),
    };
  }
}
