import request from "supertest";
import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadEnv } from "../../src/config/env.js";
import type { Database } from "../../src/db/scoped.js";
import { DEV_PASSWORD } from "../../src/db/seeds/seed.js";
import * as ops from "../../src/services/operations.js";
import { appDb, freshDatabase, SITES, USERS } from "../support/db.js";

const H = { "x-opshub-client": "web" };
let app: Express;
let db: Database;

beforeAll(async () => {
  await freshDatabase();
  db = appDb();
  const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: process.env.TEST_APP_URL!, JWT_SECRET: "x".repeat(40), WEB_ORIGIN: "http://localhost:5173/" } as NodeJS.ProcessEnv);
  app = createApp({ db, env, loginRateLimit: 1000 });
});
afterAll(async () => {
  await db.close();
});

async function login(email: string) {
  const agent = request.agent(app);
  await agent.post("/api/v1/auth/login").set(H).send({ email, password: DEV_PASSWORD }).expect(200);
  return agent;
}
const base = `/api/v1/sites/${SITES.centralStores}/inventory`;
const newItem = { sku: "NEW-001", name: "New part", unit: "each", reorderLevel: 5, openingQuantity: 10 };

describe("stock entry", () => {
  it("creates, receives, corrects and edits an item with a matching ledger", async () => {
    const agent = await login("storekeeper@opshub.local");
    const { body } = await agent.post(base).set(H).send(newItem).expect(201);
    const id: string = body.data.id;
    await agent.post(base).set(H).send({ ...newItem, sku: "new-001" }).expect(409);

    const key = randomUUID();
    for (let i = 0; i < 2; i++) await agent.post(`${base}/${id}/receive`).set(H).set("idempotency-key", key).send({ quantity: 7, note: "PO-42" });
    await agent.post(`${base}/${id}/adjust`).set(H).send({ countedQuantity: 15 }).expect(400);
    await agent.post(`${base}/${id}/adjust`).set(H).send({ countedQuantity: 15, note: "Two damaged" }).expect(200);
    await agent.patch(`${base}/${id}`).set(H).send({ name: "Renamed", reorderLevel: 20 }).expect(200);

    const detail = (await agent.get(`${base}/${id}`).expect(200)).body.data;
    expect(detail.item).toMatchObject({ name: "Renamed", reorderLevel: 20, onHand: 15 });
    expect(detail.ledger.map((l: { reason: string; delta: number }) => [l.reason, l.delta])).toEqual([
      ["adjustment", -2],
      ["receipt", 7],
      ["opening-balance", 10],
    ]);
    const reconciliation = (await agent.get(`${base}/reconciliation`).expect(200)).body.data;
    expect(reconciliation.every((r: { reconciled: boolean }) => r.reconciled)).toBe(true);
  });

  it("is refused without inventory:manage", async () => {
    const agent = await login("approver@opshub.local");
    await agent.post(base).set(H).send(newItem).expect(404);
  });
});

describe("returns", () => {
  const actor = { siteId: SITES.distribution, userId: USERS.admin, requestId: "test-returns-1" };

  it("never gives back more than was issued, and restocks the chosen item", async () => {
    const [first, second] = (await ops.listItems(db, actor, 1, 10)).items;
    const req = await ops.createRequest(db, actor, { lines: [{ itemId: first!.id, quantity: 3 }, { itemId: second!.id, quantity: 2 }] });
    await expect(ops.decideRequest(db, actor, req.id, "approved")).rejects.toMatchObject({ code: "self_approval" });
    await ops.decideRequest(db, { ...actor, userId: USERS.approver }, req.id, "approved");
    const { assignment } = await ops.assignMaterial(db, actor, req.id, randomUUID());
    const line = assignment.lines.find((l) => l.itemId === second!.id)!;
    const onHand = async (id: string) => (await ops.getItem(db, actor, id)).item.onHand;
    const before = [await onHand(first!.id), await onHand(second!.id)];

    await expect(ops.createReturn(db, actor, { assignmentId: assignment.id, quantity: 1 })).rejects.toMatchObject({ code: "line_required" });
    const attempt = () => ops.createReturn(db, actor, { assignmentId: assignment.id, requestLineId: line.id, quantity: 2 });
    const results = await Promise.allSettled([attempt(), attempt(), attempt()]);
    const made = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(made).toHaveLength(1);

    await ops.updateReturnStatus(db, actor, made[0]!.id, "inspected");
    await ops.updateReturnStatus(db, actor, made[0]!.id, "restocked");
    expect([await onHand(first!.id), await onHand(second!.id)]).toEqual([before[0], before[1]! + 2]);

    // 5 issued, 2 returned: only 3 can be consumed, and doing so closes the request.
    await expect(ops.recordConsumption(db, actor, assignment.id, 4)).rejects.toMatchObject({ code: "over_consumption" });
    await ops.recordConsumption(db, actor, assignment.id, 3);
    expect((await ops.getRequest(db, actor, req.id)).status).toBe("fulfilled");
    const other = assignment.lines.find((l) => l.itemId === first!.id)!;
    await expect(ops.createReturn(db, actor, { assignmentId: assignment.id, requestLineId: other.id, quantity: 1 })).rejects.toMatchObject({ code: "invalid_quantity" });
  });
});

describe("audit and origin", () => {
  it("lists the newest audit events first", async () => {
    const agent = await login("admin@opshub.local");
    const events = (await agent.get(`/api/v1/sites/${SITES.centralStores}/audit-events`).expect(200)).body.data;
    const times = events.map((e: { createdAt: string }) => e.createdAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it("allows only the web app's origin to read responses", async () => {
    const own = await request(app).get("/api/v1/health").set("origin", "http://localhost:5173");
    expect(own.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const other = await request(app).get("/api/v1/health").set("origin", "https://evil.vercel.app");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
