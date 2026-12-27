import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../src/db/scoped.js";
import * as ops from "../../src/services/operations.js";
import * as jobs from "../../src/services/serviceJobs.js";
import { appDb, freshDatabase, SITES, USERS } from "../support/db.js";

let db: Database;
const at = (siteId: string, userId: string = USERS.admin) => ({ siteId, userId, requestId: "test-jobs" });
const stores = at(SITES.centralStores);
const workshop = at(SITES.serviceCentre, USERS.technician);

beforeAll(async () => {
  await freshDatabase();
  db = appDb();
});
afterAll(async () => {
  await db.close();
});

describe("transfer and service job", () => {
  it("sends parts to the service centre and uses them on an approved job", async () => {
    const [item] = (await ops.listItems(db, stores, 1, 1)).items;
    const key = randomUUID();
    const send = { toSiteId: SITES.serviceCentre, quantity: 4 };
    await jobs.transferStock(db, stores, item!.id, send, key);
    await jobs.transferStock(db, stores, item!.id, send, key); // a retry must not move stock twice
    await expect(jobs.transferStock(db, stores, item!.id, { ...send, quantity: item!.onHand }, randomUUID())).rejects.toMatchObject({ code: "insufficient_stock" });
    expect((await ops.getItem(db, stores, item!.id)).item.onHand).toBe(item!.onHand - 4);
    const arrived = (await ops.listItems(db, workshop, 1, 50)).items.find((i) => i.sku === item!.sku)!;
    expect(arrived.onHand).toBe(4);

    const job = await ops.createRepair(db, workshop, { boardSerial: "JOB-1", customerName: "A Customer", fault: "Dead" });
    const part = { itemId: arrived.id, quantity: 3 };
    await ops.updateRepairStatus(db, workshop, job.id, "diagnosing");
    await expect(jobs.addRepairPart(db, workshop, job.id, part, randomUUID())).rejects.toMatchObject({ code: "invalid_transition" });
    await expect(ops.updateRepairStatus(db, workshop, job.id, "repairing")).rejects.toMatchObject({ code: "approval_needed" });
    await expect(jobs.approveRepair(db, workshop, job.id)).rejects.toMatchObject({ code: "self_approval" });
    await jobs.approveRepair(db, at(SITES.serviceCentre, USERS.approver), job.id);
    await ops.updateRepairStatus(db, workshop, job.id, "repairing");
    await jobs.addRepairPart(db, workshop, job.id, part, randomUUID());
    await expect(jobs.addRepairPart(db, workshop, job.id, part, randomUUID())).rejects.toMatchObject({ code: "insufficient_stock" });
    await jobs.addRepairPart(db, workshop, job.id, { itemId: arrived.id, quantity: 1 }, randomUUID()); // the same part again
    await jobs.transferStock(db, stores, item!.id, { ...send, quantity: 1 }, randomUUID()); // a second transfer

    const view = await jobs.getRepairJob(db, workshop, job.id);
    expect(view.parts).toMatchObject([{ sku: item!.sku, quantity: 3 }, { quantity: 1 }]);
    expect(view.stock.find((i) => i.id === arrived.id)?.onHand).toBe(1);
    for (const siteActor of [stores, workshop]) {
      expect((await ops.reconcileStock(db, siteActor)).every((r) => r.reconciled)).toBe(true);
    }
    const hub = await ops.getHubOverview(db, USERS.admin);
    expect(hub.sites.find((s) => s.siteId === SITES.serviceCentre)!.openRepairs).toBeGreaterThan(0);
  });
});
