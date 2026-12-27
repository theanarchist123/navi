import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { RepairJob, TransferStockPayload } from "@opshub/contracts";
import { recordAudit } from "../audit/audit.js";
import type { Database, Tx } from "../db/scoped.js";
import * as s from "../db/schema/index.js";
import { badRequest, conflict, notFound } from "../utils/errors.js";
import { activeConfig, idempotent, lockItem, scope, toRepair, type Actor } from "./operations.js";

const enterSite = (tx: Tx, siteId: string) => tx.execute(sql`select set_config('app.current_site_id', ${siteId}, true)`);

async function lockRepair(tx: Tx, siteId: string, repairId: string) {
  const [row] = await tx.select().from(s.repairRecords).where(and(eq(s.repairRecords.siteId, siteId), eq(s.repairRecords.id, repairId))).for("update");
  if (!row) throw notFound("Repair record not found");
  return row;
}

/** One job with the parts used on it and the site's stock that could be used. */
export async function getRepairJob(db: Database, a: Actor, repairId: string): Promise<RepairJob> {
  return db.withTenant(scope(a), async (tx) => {
    const [row] = await tx.select().from(s.repairRecords).where(and(eq(s.repairRecords.siteId, a.siteId), eq(s.repairRecords.id, repairId)));
    if (!row) throw notFound("Repair record not found");
    const parts = await tx
      .select({ part: s.repairParts, sku: s.inventoryItems.sku, name: s.inventoryItems.name })
      .from(s.repairParts)
      .innerJoin(s.inventoryItems, eq(s.inventoryItems.id, s.repairParts.itemId))
      .where(and(eq(s.repairParts.siteId, a.siteId), eq(s.repairParts.repairId, repairId)))
      .orderBy(asc(s.repairParts.usedAt));
    const stock = await tx
      .select({ id: s.inventoryItems.id, sku: s.inventoryItems.sku, name: s.inventoryItems.name, onHand: s.inventoryItems.onHand, unit: s.inventoryItems.unit })
      .from(s.inventoryItems)
      .where(eq(s.inventoryItems.siteId, a.siteId))
      .orderBy(asc(s.inventoryItems.sku));
    return {
      repair: toRepair(row, await activeConfig(tx, a.siteId)),
      parts: parts.map(({ part, sku, name }) => ({ id: part.id, sku, name, quantity: part.quantity, usedAt: part.usedAt.toISOString() })),
      stock,
    };
  });
}

/** Go-ahead for the work. The person who logged the job cannot give it. */
export async function approveRepair(db: Database, a: Actor, repairId: string) {
  return db.withTenant(scope(a), async (tx) => {
    const job = await lockRepair(tx, a.siteId, repairId);
    if (job.createdBy === a.userId) throw conflict("self_approval", "You logged this job, so another approver must approve it.");
    if (job.approvedAt || (job.status !== "received" && job.status !== "diagnosing")) {
      throw conflict("invalid_transition", "This job is not waiting for approval");
    }
    const [row] = await tx.update(s.repairRecords).set({ approvedBy: a.userId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(s.repairRecords.id, repairId)).returning();
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "repair.approved", entityType: "repair", entityId: repairId, requestId: a.requestId });
    return toRepair(row!, await activeConfig(tx, a.siteId));
  });
}

/** Takes a part out of this site's stock and records it against the job, atomically. */
export async function addRepairPart(db: Database, a: Actor, repairId: string, input: { itemId: string; quantity: number }, key: string) {
  return db.withTenant(scope(a), async (tx) => {
    const { value } = await idempotent(tx, a, key, "repair.part", { repairId, ...input }, async () => {
      const job = await lockRepair(tx, a.siteId, repairId);
      if (job.status !== "repairing" && job.status !== "testing") {
        throw conflict("invalid_transition", "Parts can be recorded only while the job is being repaired or tested");
      }
      const item = await lockItem(tx, a.siteId, input.itemId);
      if (item.onHand < input.quantity) throw conflict("insufficient_stock", `Only ${item.onHand} ${item.unit} of ${item.sku} in stock`);
      const balance = item.onHand - input.quantity;
      await tx.update(s.inventoryItems).set({ onHand: balance, updatedAt: new Date() }).where(eq(s.inventoryItems.id, item.id));
      const [part] = await tx.insert(s.repairParts).values({ siteId: a.siteId, repairId, itemId: item.id, quantity: input.quantity, usedBy: a.userId }).returning();
      await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId: item.id, delta: -input.quantity, balanceAfter: balance, reason: "repair", refType: "repair-part", refId: part!.id, actorId: a.userId, note: job.boardSerial });
      await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "repair.part-used", entityType: "repair", entityId: repairId, metadata: { sku: item.sku, quantity: input.quantity }, requestId: a.requestId });
      return { id: part!.id };
    });
    return value;
  });
}

/**
 * Moves stock to another site in one transaction. The item is matched there by SKU and created if
 * missing. The caller must already have checked that the user may access the destination site.
 */
export async function transferStock(db: Database, a: Actor, itemId: string, input: TransferStockPayload, key: string) {
  if (input.toSiteId === a.siteId) throw badRequest("Choose a different site");
  return db.withTenant(scope(a), async (tx) => {
    const { value } = await idempotent(tx, a, key, "stock.transfer", { itemId, ...input }, async () => {
      const item = await lockItem(tx, a.siteId, itemId);
      if (item.onHand < input.quantity) throw conflict("insufficient_stock", `Only ${item.onHand} ${item.unit} of ${item.sku} in stock`);
      const [from] = await tx.select({ name: s.sites.name }).from(s.sites).where(eq(s.sites.id, a.siteId));
      const transferId = randomUUID();
      const remaining = item.onHand - input.quantity;
      await tx.update(s.inventoryItems).set({ onHand: remaining, updatedAt: new Date() }).where(eq(s.inventoryItems.id, itemId));

      await enterSite(tx, input.toSiteId);
      const [to] = await tx.select({ name: s.sites.name }).from(s.sites).where(eq(s.sites.id, input.toSiteId));
      if (!to) throw notFound("Site not found");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sku:${input.toSiteId}:${item.sku.toLowerCase()}`}))`);
      let [target] = await tx.select().from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, input.toSiteId), sql`lower(${s.inventoryItems.sku}) = lower(${item.sku})`)).for("update");
      if (!target) {
        [target] = await tx.insert(s.inventoryItems).values({ siteId: input.toSiteId, sku: item.sku, name: item.name, unit: item.unit, onHand: 0, reorderLevel: 0, unitCost: item.unitCost }).returning();
      } else if (target.unit !== item.unit) {
        throw conflict("unit_mismatch", `${item.sku} is counted in "${target.unit}" at ${to.name}, but in "${item.unit}" here`);
      }
      const arrived = target!.onHand + input.quantity;
      await tx.update(s.inventoryItems).set({ onHand: arrived, updatedAt: new Date() }).where(eq(s.inventoryItems.id, target!.id));
      await tx.insert(s.stockLedger).values({ siteId: input.toSiteId, itemId: target!.id, delta: input.quantity, balanceAfter: arrived, reason: "transfer", refType: "transfer-in", refId: transferId, actorId: a.userId, note: `From ${from?.name ?? "another site"}` });
      await recordAudit(tx, { siteId: input.toSiteId, actorId: a.userId, action: "stock.transferred-in", entityType: "inventory_item", entityId: target!.id, metadata: { sku: item.sku, quantity: input.quantity }, requestId: a.requestId });

      await enterSite(tx, a.siteId);
      await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId, delta: -input.quantity, balanceAfter: remaining, reason: "transfer", refType: "transfer-out", refId: transferId, actorId: a.userId, note: `To ${to.name}${input.note ? `: ${input.note}` : ""}` });
      await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "stock.transferred-out", entityType: "inventory_item", entityId: itemId, metadata: { sku: item.sku, quantity: input.quantity, toSite: input.toSiteId }, requestId: a.requestId });
      return { remaining, destination: to.name };
    });
    return value;
  });
}
