import { beforeEach, expect, it } from "vitest";
import { Broker, openDatabase, type Principal } from "../src/index.ts";

const owner: Principal = { id: "user:owner", kind: "user", name: "Owner", roles: ["owner"] };
type Doing = "see" | "create" | "write" | "delete";
const able = (can: Doing[], table: string, kind: Principal["kind"] = "user"): Principal => ({
  id: `${kind}:${can.join("-")}`,
  kind,
  name: "Someone",
  permissions: [{ can, tables: [table], fields: ["all"], whose: "any", if: true }],
});
const refused = expect.objectContaining({ code: "CF-AUTH001" });

let broker: Broker;
beforeEach(() => {
  broker = new Broker({ db: openDatabase(":memory:") });
  broker.groups.create(owner, "supporters", { label: "Supporters", what: "People who give" });
  broker.groups.addMembers(owner, "supporters", [{ email: "ann@example.com" }]);
});

it("asks groups like any collection, as someone", () => {
  const { groups } = broker.asPerson(able(["see"], "groups")).content;
  expect(groups.find().map((g) => g.label)).toEqual(["Supporters"]);
  expect(() => groups.update({ name: "supporters" }, { label: "Mine" })).toThrow(refused);
  expect(() => groups.remove({ name: "supporters" })).toThrow(refused);
  expect(() => broker.asPerson(able(["see"], "members")).content.groups.find()).toThrow(refused);
});

it("is only for people, whatever a key or an AI helper was allowed", () => {
  const { groups } = broker.asPerson(able(["see"], "groups", "agent")).content;
  expect(() => groups.find()).toThrow(refused);
});

it("keeps who's in a group for those who may see members", () => {
  const looksAfterGroups = able(["see", "create", "write", "delete"], "groups");
  expect(broker.groups.sizes(looksAfterGroups).get("supporters")).toBe(1);
  expect(() => broker.groups.findMembers(looksAfterGroups, "supporters")).toThrow(refused);
  expect(() =>
    broker.groups.addMembers(looksAfterGroups, "supporters", [{ email: "bo@example.com" }]),
  ).toThrow(refused);
  const seesMembers = able(["see"], "members");
  expect(broker.groups.findMembers(seesMembers, "supporters")).toHaveLength(1);
  expect(() => broker.groups.update(seesMembers, "supporters", { label: "Mine" })).toThrow(refused);
});

it("lets a plugin make and change only groups of its own", () => {
  const plugin: Principal = { id: "plugin:courses", kind: "plugin", name: "courses" };
  broker.groups.create(plugin, "courses:autumn", { label: "Autumn" });
  broker.groups.update(plugin, "courses:autumn", { label: "Autumn course" });
  expect(broker.groups.get("courses:autumn")?.label).toBe("Autumn course");
  expect(() => broker.groups.remove(plugin, "supporters")).toThrow(/groups of its own/);
  broker.groups.remove(plugin, "courses:autumn");
  expect(broker.groups.get("courses:autumn")).toBeNull();
});
