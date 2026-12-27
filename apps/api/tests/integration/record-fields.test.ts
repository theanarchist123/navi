import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../src/db/scoped.js";
import * as ops from "../../src/services/operations.js";
import { adminPool, appDb, freshDatabase, SITES, USERS } from "../support/db.js";

let db: Database;
const actor = { siteId: SITES.serviceCentre, userId: USERS.admin, requestId: "test-fields" };

beforeAll(async () => {
  await freshDatabase();
  db = appDb();
  const admin = adminPool();
  // Add a required repair field and a calculated value, as publishing them from the builder would.
  const { rows } = await admin.query("select r.id, r.configuration from site_releases r join site_active_releases a on a.release_id = r.id where a.site_id = $1", [SITES.serviceCentre]);
  const config = rows[0].configuration;
  const node = config.modules.nodes.find((n: { moduleType: string }) => n.moduleType === "pcb-repair");
  config.customFields = [{ id: "fault", nodeId: node.id, name: "fault", type: "string", required: true }];
  config.calculatedFieldDefinitions = [{ id: "twice", label: "Twice on hand", expression: "onHand * 2", inputs: { onHand: "number" }, resultType: "number" }];
  await admin.query("alter table site_releases disable trigger user");
  await admin.query("update site_releases set configuration = $1 where id = $2", [config, rows[0].id]);
  await admin.query("alter table site_releases enable trigger user");
  await admin.end();
});
afterAll(async () => {
  await db.close();
});

describe("configured fields", () => {
  it("requires, stores and returns a module's custom field", async () => {
    await expect(ops.createRepair(db, actor, { boardSerial: "B-1" })).rejects.toMatchObject({ code: "invalid_fields" });
    const made = await ops.createRepair(db, actor, { boardSerial: "B-1", extras: { fault: "No power" } });
    expect(made.extras).toEqual({ fault: "No power" });
    const listed = (await ops.listRepairs(db, actor, 1, 100)).items.find((r) => r.id === made.id);
    expect(listed?.extras).toEqual({ fault: "No power" });
  });

  it("returns calculated values with each item", async () => {
    // The Service Centre seed has no stock of its own.
    await ops.createItem(db, actor, { sku: "CALC-1", name: "Part", unit: "each", reorderLevel: 1, openingQuantity: 4 });
    const [item] = (await ops.listItems(db, actor, 1, 1)).items;
    expect(item!.calculated).toEqual([{ id: "twice", label: "Twice on hand", value: item!.onHand * 2 }]);
  });
});
