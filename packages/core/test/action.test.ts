import { beforeEach, expect, it } from "vitest";
import type { Action } from "../src/access/action.ts";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

/** The broker with what its own files use. */
class Open extends Broker {
  override allow(p: Principal, action: Action): void {
    super.allow(p, action);
  }
  override change<T>(run: () => T): T {
    return super.change(run);
  }
  override audit(p: Principal, action: string, target: string, summary: string): void {
    super.audit(p, action, target, summary);
  }
  rename(name: string): void {
    this.db.principals.find({ id: owner.id }).set({ name });
  }
}

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
const claude: Principal = {
  id: "agent:claude",
  kind: "agent",
  name: "Claude",
  permissions: [
    { can: ["see", "create"], tables: ["redirects"], fields: ["all"], whose: "any", if: true },
  ],
};
const code = (wanted: string) => expect.objectContaining({ code: wanted });
let broker: Open;
beforeEach(() => {
  broker = new Open({ db: openDatabase(":memory:") });
  broker.principal(owner);
});
const name = () => broker.principal(owner).name;

it("is for whoever a role opens it to", () => {
  const action = { can: "create", table: "redirects", to: "add redirects" } as const;
  broker.allow(owner, action);
  broker.allow(claude, action);
  expect(() => broker.allow({ ...claude, permissions: [] }, action)).toThrow(/add redirects/);
});

it("can be for people only, whatever an agent was allowed", () => {
  const action = { can: "create", table: "redirects", to: "add redirects", person: true } as const;
  broker.allow(owner, action);
  expect(() => broker.allow(claude, action)).toThrow(code("CF-AUTH001"));
  expect(() => broker.allow(claude, { can: "anyone", to: "add a passkey", person: true })).toThrow(
    code("CF-AUTH001"),
  );
});

it("can ask to confirm it's them, but says first when they may not at all", () => {
  const action = { can: "write", table: "people", to: "invite people", confirm: true } as const;
  broker.allow(owner, action);
  expect(() => broker.allow({ ...owner, confirmed: false }, action)).toThrow(code("CF-AUTH008"));
  expect(() => broker.allow({ ...claude, confirmed: false }, action)).toThrow(code("CF-AUTH011"));
});

it("isn't saved without a line in the activity log", () => {
  expect(() => broker.change(() => broker.rename("Quiet"))).toThrow(/no line in the activity log/);
  expect(name()).toBe("Owner");
  broker.change(() => {
    broker.rename("Said");
    broker.audit(owner, "person.rename", owner.id, "Changed their name");
  });
  expect(name()).toBe("Said");
  expect(broker.change(() => "nothing to do")).toBe("nothing to do");
});
