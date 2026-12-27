import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../../src/db/scoped.js";
import * as ops from "../../src/services/operations.js";
import { adminPool, appDb, freshDatabase, SITES, USERS } from "../support/db.js";

let db: Database;
const by = (userId: string) => ({ siteId: SITES.distribution, userId, requestId: "test-rules" });

beforeAll(async () => {
  await freshDatabase();
  db = appDb();
  const admin = adminPool();
  // Give the live release approval rules, as publishing them from the builder would.
  const { rows } = await admin.query(
    "select r.id, r.configuration from site_releases r join site_active_releases a on a.release_id = r.id where a.site_id = $1",
    [SITES.distribution],
  );
  const config = rows[0].configuration;
  const node = config.modules.nodes.find((n: { moduleType: string }) => n.moduleType === "approval");
  node.config = { ...node.config, slaHours: 24, reminderHours: 4, secondApprovalAboveQuantity: 5 };
  await admin.query("alter table site_releases disable trigger user");
  await admin.query("update site_releases set configuration = $1 where id = $2", [config, rows[0].id]);
  await admin.query("alter table site_releases enable trigger user");
  await admin.end();
});
afterAll(async () => {
  await db.close();
});

async function newRequest(quantity: number) {
  const [item] = (await ops.listItems(db, by(USERS.dispatcher), 1, 10)).items;
  return ops.createRequest(db, by(USERS.dispatcher), { itemId: item!.id, quantity });
}

describe("approval rules", () => {
  it("sets a deadline and approves a small request with one approval", async () => {
    const req = await newRequest(5);
    expect(req.requiredApprovals).toBe(1);
    expect(Date.parse(req.dueAt!) - Date.parse(req.createdAt)).toBeGreaterThan(23 * 3_600_000);
    expect((await ops.decideRequest(db, by(USERS.approver), req.id, "approved")).status).toBe("approved");
  });

  it("needs two different people above the threshold", async () => {
    const req = await newRequest(6);
    expect(req.requiredApprovals).toBe(2);

    const first = await ops.decideRequest(db, by(USERS.approver), req.id, "approved");
    expect(first).toMatchObject({ status: "submitted", signedOffBy: [USERS.approver] });
    await expect(ops.decideRequest(db, by(USERS.approver), req.id, "approved")).rejects.toMatchObject({ code: "already_approved" });
    await expect(ops.assignMaterial(db, by(USERS.admin), req.id, randomUUID())).rejects.toMatchObject({ code: "invalid_transition" });

    const second = await ops.decideRequest(db, by(USERS.admin), req.id, "approved");
    expect(second).toMatchObject({ status: "approved", dueAt: null });
  });

  it("lets one rejection stop a request that already has an approval", async () => {
    const req = await newRequest(9);
    await ops.decideRequest(db, by(USERS.approver), req.id, "approved");
    expect((await ops.decideRequest(db, by(USERS.admin), req.id, "rejected")).status).toBe("rejected");
  });
});
