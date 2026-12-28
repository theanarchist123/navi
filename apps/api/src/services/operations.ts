import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { and, asc, count, desc, eq, gte, ilike, inArray, ne, or, sql } from "drizzle-orm";
import type {
  Assignment,
  ConsumptionRecord,
  HubOverviewResponse,
  PaginatedResponse,
  RepairRecord,
  RepairStatus,
  RequestRecord,
  ReturnRecord,
  ReturnStatus,
  SearchResultItem,
  SiteConfiguration,
  StockItem,
  StockSummary,
} from "@opshub/contracts";
import { recordAudit } from "../audit/audit.js";
import type { Database, Tx } from "../db/scoped.js";
import * as s from "../db/schema/index.js";
import { validateExtras, visibleExtras } from "../fields/runtime.js";
import { evaluateExpression, type ExpressionValue } from "../compiler/expression.js";
import { getActiveRelease, parseStoredConfig } from "../repositories/releases.js";
import { canTransition, repairTransitions, requestTransitions, returnTransitions } from "../workflows/transitions.js";
import { AppError, conflict, notFound } from "../utils/errors.js";

export interface Actor {
  siteId: string;
  userId: string;
  requestId: string;
}
export const scope = (a: Actor) => ({ siteId: a.siteId, userId: a.userId });

export class InsufficientStock extends AppError {
  constructor(available: number, requested: number) {
    super(409, "insufficient_stock", `Insufficient stock: ${available} available, ${requested} requested`);
  }
}

const toStockItem = (r: typeof s.inventoryItems.$inferSelect, cfg: SiteConfiguration | null): StockItem => ({
  id: r.id,
  siteId: r.siteId,
  sku: r.sku,
  name: r.name,
  unit: r.unit,
  onHand: r.onHand,
  reorderLevel: r.reorderLevel,
  extras: cfg ? visibleExtras(cfg, "inventory_item", r.extras) : {},
  calculated: cfg ? calculatedValues(cfg, r) : [],
  updatedAt: r.updatedAt.toISOString(),
});

type LineRow = typeof s.requestLines.$inferSelect & { sku: string; name: string };

/** The site's calculated fields for one item, from its stock figures and item fields (never cost figures). */
function calculatedValues(cfg: SiteConfiguration, r: typeof s.inventoryItems.$inferSelect) {
  if (!cfg.calculatedFieldDefinitions.length) return [];
  const values: Record<string, ExpressionValue> = {};
  for (const [key, v] of Object.entries(visibleExtras(cfg, "inventory_item", r.extras))) {
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") values[key] = v;
  }
  values.onHand = r.onHand;
  values.reorderLevel = r.reorderLevel;
  return cfg.calculatedFieldDefinitions.flatMap((d) => {
    const value = evaluateExpression(d.expression, values);
    return value === null ? [] : [{ id: d.id, label: d.label, value }];
  });
}

const approvalSettings = (cfg: SiteConfiguration | null) => cfg?.modules.nodes.find((n) => n.moduleType === "approval")?.config ?? {};

/** The deadline and reminder times for a waiting request, from the site's approval settings. */
function deadlines(r: typeof s.requests.$inferSelect, cfg: SiteConfiguration | null) {
  const { slaHours, reminderHours } = approvalSettings(cfg);
  const after = (hours: unknown) =>
    r.status === "submitted" && typeof hours === "number" && hours > 0 ? new Date(r.statusChangedAt.getTime() + hours * 3_600_000).toISOString() : null;
  return { dueAt: after(slaHours), remindAt: after(reminderHours) };
}

async function signOffs(tx: Tx, siteId: string, requestIds: string[]) {
  const byRequest = new Map<string, string[]>();
  if (requestIds.length === 0) return byRequest;
  const rows = await tx.select().from(s.approvalSteps).where(and(eq(s.approvalSteps.siteId, siteId), inArray(s.approvalSteps.requestId, requestIds)));
  for (const r of rows) byRequest.set(r.requestId, [...(byRequest.get(r.requestId) ?? []), r.decidedBy]);
  return byRequest;
}

const toRequest = (r: typeof s.requests.$inferSelect, lines: LineRow[], cfg: SiteConfiguration | null, signedOffBy: string[] = []): RequestRecord => ({
  requiredApprovals: r.requiredApprovals,
  signedOffBy,
  ...deadlines(r, cfg),
  id: r.id,
  siteId: r.siteId,
  lines: lines.map((l) => ({ id: l.id, itemId: l.itemId, sku: l.sku, name: l.name, quantity: l.quantity, extras: cfg ? visibleExtras(cfg, "request_line", l.extras) : {} })),
  status: r.status,
  requestedBy: r.requestedBy,
  releaseVersion: r.releaseVersion,
  createdAt: r.createdAt.toISOString(),
  statusChangedAt: r.statusChangedAt.toISOString(),
  ageSeconds: Math.max(0, Math.floor((Date.now() - r.statusChangedAt.getTime()) / 1000)),
});

/** Adds the requester's display name, so screens can say who asked. */
async function withRequesters(tx: Tx, items: RequestRecord[]): Promise<RequestRecord[]> {
  if (items.length === 0) return items;
  const rows = await tx.select({ id: s.users.id, name: s.users.displayName }).from(s.users).where(inArray(s.users.id, [...new Set(items.map((i) => i.requestedBy))]));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return items.map((i) => ({ ...i, requestedByName: names.get(i.requestedBy) }));
}

/** The active configuration for the tenant in `tx`, or null when the site has no release. */
export async function activeConfig(tx: Tx, siteId: string): Promise<SiteConfiguration | null> {
  const active = await getActiveRelease(tx, siteId);
  return active ? parseStoredConfig(active.configuration) : null;
}

/** Loads lines for the given requests, grouped by request, in a stable (item id) order. */
async function linesFor(tx: Tx, siteId: string, requestIds: string[]) {
  const byRequest = new Map<string, LineRow[]>();
  if (requestIds.length === 0) return byRequest;
  const rows = await tx
    .select({ line: s.requestLines, sku: s.inventoryItems.sku, name: s.inventoryItems.name })
    .from(s.requestLines)
    .innerJoin(s.inventoryItems, and(eq(s.inventoryItems.siteId, s.requestLines.siteId), eq(s.inventoryItems.id, s.requestLines.itemId)))
    .where(and(eq(s.requestLines.siteId, siteId), inArray(s.requestLines.requestId, requestIds)))
    .orderBy(asc(s.requestLines.itemId));
  for (const { line, sku, name } of rows) byRequest.set(line.requestId, [...(byRequest.get(line.requestId) ?? []), { ...line, sku, name }]);
  return byRequest;
}

const toAssignment = (r: typeof s.assignments.$inferSelect, lines: LineRow[]): Assignment => ({
  id: r.id,
  siteId: r.siteId,
  requestId: r.requestId,
  quantity: r.quantity,
  configVersion: r.configVersion,
  lines: lines.map((l) => ({ id: l.id, itemId: l.itemId, sku: l.sku, name: l.name, quantity: l.quantity })),
  assignedBy: r.assignedBy,
  createdAt: r.createdAt.toISOString(),
});

const toConsumption = (r: typeof s.consumptionRecords.$inferSelect): ConsumptionRecord => ({
  id: r.id,
  siteId: r.siteId,
  assignmentId: r.assignmentId,
  quantity: r.quantity,
  recordedBy: r.recordedBy,
  createdAt: r.createdAt.toISOString(),
});

const toReturn = (r: typeof s.returnRecords.$inferSelect, item: { sku: string; name: string } | null | undefined, cfg: SiteConfiguration | null): ReturnRecord => ({
  extras: cfg ? visibleExtras(cfg, "return", r.extras) : {},
  id: r.id,
  siteId: r.siteId,
  assignmentId: r.assignmentId,
  requestLineId: r.requestLineId,
  sku: item?.sku ?? null,
  name: item?.name ?? null,
  quantity: r.quantity,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
});

export const toRepair = (r: typeof s.repairRecords.$inferSelect, cfg: SiteConfiguration | null): RepairRecord => ({
  extras: cfg ? visibleExtras(cfg, "repair", r.extras) : {},
  customerName: r.customerName,
  customerContact: r.customerContact,
  fault: r.fault,
  needsApproval: r.needsApproval,
  approvedAt: r.approvedAt?.toISOString() ?? null,
  createdBy: r.createdBy,
  id: r.id,
  siteId: r.siteId,
  boardSerial: r.boardSerial,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
});

// ---------------------------------------------------------------- reads

export async function listItems(db: Database, a: Actor, page: number, pageSize: number): Promise<PaginatedResponse<StockItem>> {
  return db.withTenant(scope(a), async (tx) => {
    const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(s.inventoryItems).where(eq(s.inventoryItems.siteId, a.siteId));
    const rows = await tx.select().from(s.inventoryItems).where(eq(s.inventoryItems.siteId, a.siteId)).orderBy(s.inventoryItems.sku).limit(pageSize).offset((page - 1) * pageSize);
    const cfg = await activeConfig(tx, a.siteId);
    return { items: rows.map((r) => toStockItem(r, cfg)), page, pageSize, total };
  });
}

export async function getItem(db: Database, a: Actor, itemId: string) {
  return db.withTenant(scope(a), async (tx) => {
    const [row] = await tx.select().from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), eq(s.inventoryItems.id, itemId)));
    if (!row) throw notFound("Item not found");
    const ledger = await tx.select().from(s.stockLedger).where(eq(s.stockLedger.itemId, itemId)).orderBy(desc(s.stockLedger.createdAt)).limit(50);
    return {
      item: toStockItem(row, await activeConfig(tx, a.siteId)),
      ledger: ledger.map((l) => ({ id: l.id, delta: l.delta, balanceAfter: l.balanceAfter, reason: l.reason, note: l.note, refType: l.refType, refId: l.refId, createdAt: l.createdAt.toISOString() })),
    };
  });
}

export async function listRequests(db: Database, a: Actor, page: number, pageSize: number): Promise<PaginatedResponse<RequestRecord>> {
  return db.withTenant(scope(a), async (tx) => {
    const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(s.requests).where(eq(s.requests.siteId, a.siteId));
    const rows = await tx.select().from(s.requests).where(eq(s.requests.siteId, a.siteId)).orderBy(desc(s.requests.createdAt)).limit(pageSize).offset((page - 1) * pageSize);
    const lines = await linesFor(tx, a.siteId, rows.map((r) => r.id));
    const cfg = await activeConfig(tx, a.siteId);
    const signed = await signOffs(tx, a.siteId, rows.map((r) => r.id));
    const items = await withRequesters(tx, rows.map((r) => toRequest(r, lines.get(r.id) ?? [], cfg, signed.get(r.id))));
    return { items, page, pageSize, total };
  });
}

export async function getRequest(db: Database, a: Actor, id: string): Promise<RequestRecord> {
  return db.withTenant(scope(a), async (tx) => {
    const [row] = await tx.select().from(s.requests).where(and(eq(s.requests.siteId, a.siteId), eq(s.requests.id, id)));
    if (!row) throw notFound("Request not found");
    const lines = (await linesFor(tx, a.siteId, [id])).get(id) ?? [];
    return toRequest(row, lines, await activeConfig(tx, a.siteId), (await signOffs(tx, a.siteId, [id])).get(id));
  });
}

export async function listAssignments(db: Database, a: Actor): Promise<Assignment[]> {
  return db.withTenant(scope(a), async (tx) => {
    const rows = await tx.select().from(s.assignments).where(eq(s.assignments.siteId, a.siteId)).orderBy(desc(s.assignments.createdAt));
    const lines = await linesFor(tx, a.siteId, rows.map((r) => r.requestId));
    const ids = rows.map((r) => r.id);
    const used = ids.length
      ? await tx.select({ id: s.consumptionRecords.assignmentId, n: sql<number>`coalesce(sum(${s.consumptionRecords.quantity}), 0)::int` }).from(s.consumptionRecords).where(and(eq(s.consumptionRecords.siteId, a.siteId), inArray(s.consumptionRecords.assignmentId, ids))).groupBy(s.consumptionRecords.assignmentId)
      : [];
    const back = ids.length
      ? await tx.select({ id: s.returnRecords.assignmentId, n: sql<number>`coalesce(sum(${s.returnRecords.quantity}), 0)::int` }).from(s.returnRecords).where(and(eq(s.returnRecords.siteId, a.siteId), inArray(s.returnRecords.assignmentId, ids), ne(s.returnRecords.status, "rejected"))).groupBy(s.returnRecords.assignmentId)
      : [];
    const sum = (list: { id: string | null; n: number }[], id: string) => list.find((x) => x.id === id)?.n ?? 0;
    return rows.map((r) => ({ ...toAssignment(r, lines.get(r.requestId) ?? []), consumed: sum(used, r.id), returned: sum(back, r.id) }));
  });
}

// ---------------------------------------------------------------- writes

export async function createRequest(
  db: Database,
  a: Actor,
  input:
    | { lines: { itemId: string; quantity: number; extras?: Record<string, unknown> | undefined }[]; note?: string | undefined }
    | { itemId: string; quantity: number; note?: string | undefined },
): Promise<RequestRecord> {
  const linesInput = "lines" in input && input.lines ? input.lines : [{ itemId: (input as { itemId: string }).itemId, quantity: (input as { quantity: number }).quantity }];
  return db.withTenant(scope(a), async (tx) => {
    const itemIds = linesInput.map((l) => l.itemId);
    const found = await tx.select({ id: s.inventoryItems.id, unitCost: s.inventoryItems.unitCost }).from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), inArray(s.inventoryItems.id, itemIds)));
    if (found.length !== new Set(itemIds).size) throw notFound("Item not found");
    const active = await getActiveRelease(tx, a.siteId);
    if (!active) throw conflict("no_active_release", "Site has no active configuration release");
    const cfg = parseStoredConfig(active.configuration);
    const cleaned = linesInput.map((l) => ({ ...l, extras: validateExtras(cfg, "request_line", l.extras, { requireAll: true }) }));
    const { secondApprovalAboveQuantity: aboveQuantity, secondApprovalAboveValue: aboveValue } = approvalSettings(cfg);
    const cost = new Map(found.map((i) => [i.id, Number(i.unitCost)]));
    const quantity = linesInput.reduce((sum, l) => sum + l.quantity, 0);
    const value = linesInput.reduce((sum, l) => sum + l.quantity * (cost.get(l.itemId) ?? 0), 0);
    const needsSecond = (typeof aboveQuantity === "number" && quantity > aboveQuantity) || (typeof aboveValue === "number" && value > aboveValue);
    const [row] = await tx
      .insert(s.requests)
      .values({ siteId: a.siteId, status: "submitted", requestedBy: a.userId, releaseVersion: active.version, note: input.note ?? null, requiredApprovals: needsSecond ? 2 : 1 })
      .returning();
    const lines = await tx
      .insert(s.requestLines)
      .values(cleaned.map((l) => ({ siteId: a.siteId, requestId: row!.id, itemId: l.itemId, quantity: l.quantity, extras: l.extras })))
      .returning();
    const invRows = await tx.select({ id: s.inventoryItems.id, sku: s.inventoryItems.sku, name: s.inventoryItems.name }).from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), inArray(s.inventoryItems.id, itemIds)));
    const invMap = new Map(invRows.map((r) => [r.id, r]));
    const lineRows: LineRow[] = lines.map((l) => ({ ...l, sku: invMap.get(l.itemId)?.sku ?? "", name: invMap.get(l.itemId)?.name ?? "" }));
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "request.submitted", entityType: "request", entityId: row!.id, metadata: { lines: cleaned.length }, configVersion: active.version, requestId: a.requestId });
    return toRequest(row!, lineRows, cfg);
  });
}

export async function lockItem(tx: Tx, siteId: string, itemId: string) {
  const [row] = await tx.select().from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, siteId), eq(s.inventoryItems.id, itemId))).for("update");
  if (!row) throw notFound("Item not found");
  return row;
}

export async function createItem(
  db: Database,
  a: Actor,
  input: { sku: string; name: string; unit: string; reorderLevel: number; openingQuantity: number; unitCost?: number | undefined; extras?: Record<string, unknown> | undefined },
): Promise<StockItem> {
  return db.withTenant(scope(a), async (tx) => {
    const active = await getActiveRelease(tx, a.siteId);
    if (!active) throw conflict("no_active_release", "Site has no active configuration release");
    const cfg = parseStoredConfig(active.configuration);
    const extras = validateExtras(cfg, "inventory_item", input.extras, { requireAll: true });
    // Serialises concurrent creates so two SKUs differing only in case cannot both be inserted.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sku:${a.siteId}:${input.sku.toLowerCase()}`}))`);
    const [taken] = await tx.select({ id: s.inventoryItems.id }).from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), sql`lower(${s.inventoryItems.sku}) = lower(${input.sku})`));
    if (taken) throw conflict("duplicate_sku", `An item with SKU "${input.sku}" already exists`);
    const [row] = await tx
      .insert(s.inventoryItems)
      .values({ siteId: a.siteId, sku: input.sku, name: input.name, unit: input.unit, reorderLevel: input.reorderLevel, onHand: input.openingQuantity, unitCost: (input.unitCost ?? 0).toFixed(2), extras })
      .returning();
    if (input.openingQuantity > 0) {
      await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId: row!.id, delta: input.openingQuantity, balanceAfter: input.openingQuantity, reason: "opening-balance", refType: "item", refId: row!.id, actorId: a.userId, configVersion: active.version });
    }
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "item.created", entityType: "inventory_item", entityId: row!.id, metadata: { sku: input.sku, openingQuantity: input.openingQuantity }, configVersion: active.version, requestId: a.requestId });
    return toStockItem(row!, cfg);
  });
}

/** Goods received. Retrying with the same Idempotency-Key cannot add the stock twice. */
export async function receiveStock(db: Database, a: Actor, itemId: string, input: { quantity: number; note?: string | undefined }, idempotencyKey: string): Promise<{ item: StockItem; replayed: boolean }> {
  return db.withTenant(scope(a), async (tx) => {
    const { value, replayed } = await idempotent(tx, a, idempotencyKey, "stock.receive", { itemId, ...input }, async () => {
      await lockItem(tx, a.siteId, itemId);
      const [row] = await tx.update(s.inventoryItems).set({ onHand: sql`${s.inventoryItems.onHand} + ${input.quantity}`, updatedAt: new Date() }).where(eq(s.inventoryItems.id, itemId)).returning();
      const active = await getActiveRelease(tx, a.siteId);
      await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId, delta: input.quantity, balanceAfter: row!.onHand, reason: "receipt", refType: "receipt", refId: randomUUID(), actorId: a.userId, configVersion: active?.version ?? null, note: input.note || null });
      await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "stock.received", entityType: "inventory_item", entityId: itemId, metadata: { quantity: input.quantity }, configVersion: active?.version, requestId: a.requestId });
      return toStockItem(row!, active ? parseStoredConfig(active.configuration) : null);
    });
    return { item: value, replayed };
  });
}

/** Sets stock to a physically counted quantity; the difference is written to the ledger with the reason. */
export async function adjustStock(db: Database, a: Actor, itemId: string, input: { countedQuantity: number; note: string }): Promise<StockItem> {
  return db.withTenant(scope(a), async (tx) => {
    const current = await lockItem(tx, a.siteId, itemId);
    const delta = input.countedQuantity - current.onHand;
    if (delta === 0) throw conflict("no_change", `Stock is already ${current.onHand}`);
    const [row] = await tx.update(s.inventoryItems).set({ onHand: input.countedQuantity, updatedAt: new Date() }).where(eq(s.inventoryItems.id, itemId)).returning();
    const active = await getActiveRelease(tx, a.siteId);
    await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId, delta, balanceAfter: input.countedQuantity, reason: "adjustment", refType: "adjustment", refId: randomUUID(), actorId: a.userId, configVersion: active?.version ?? null, note: input.note });
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "stock.adjusted", entityType: "inventory_item", entityId: itemId, metadata: { from: current.onHand, to: input.countedQuantity, note: input.note }, configVersion: active?.version, requestId: a.requestId });
    return toStockItem(row!, active ? parseStoredConfig(active.configuration) : null);
  });
}

/** Edits item details and sets (or clears, with null) configured field values. Hidden fields' stored values are untouched. */
export async function updateItem(
  db: Database,
  a: Actor,
  itemId: string,
  input: { name?: string | undefined; unit?: string | undefined; reorderLevel?: number | undefined; unitCost?: number | undefined; extras?: Record<string, unknown> | undefined },
): Promise<StockItem> {
  return db.withTenant(scope(a), async (tx) => {
    const active = await getActiveRelease(tx, a.siteId);
    if (!active) throw conflict("no_active_release", "Site has no active configuration release");
    const cfg = parseStoredConfig(active.configuration);
    const [row] = await tx.select().from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), eq(s.inventoryItems.id, itemId))).for("update");
    if (!row) throw notFound("Item not found");
    const cleaned = validateExtras(cfg, "inventory_item", input.extras, { requireAll: false, allowClear: true });
    const merged: Record<string, unknown> = { ...(row.extras as Record<string, unknown>) };
    for (const [k, v] of Object.entries(cleaned)) {
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    const details = { name: input.name, unit: input.unit, reorderLevel: input.reorderLevel, unitCost: input.unitCost?.toFixed(2) };
    const [updated] = await tx.update(s.inventoryItems).set({ ...details, extras: merged, updatedAt: new Date() }).where(eq(s.inventoryItems.id, itemId)).returning();
    const changed = [...Object.entries(details).filter(([, v]) => v !== undefined).map(([k]) => k), ...Object.keys(cleaned)];
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "item.updated", entityType: "inventory_item", entityId: itemId, metadata: { keys: changed }, configVersion: active.version, requestId: a.requestId });
    return toStockItem(updated!, cfg);
  });
}

async function lockRequest(tx: Tx, siteId: string, id: string) {
  const [row] = await tx.select().from(s.requests).where(and(eq(s.requests.siteId, siteId), eq(s.requests.id, id))).for("update");
  if (!row) throw notFound("Request not found");
  return row;
}

export async function decideRequest(db: Database, a: Actor, requestId: string, decision: "approved" | "rejected", comment?: string): Promise<RequestRecord> {
  return db.withTenant(scope(a), async (tx) => {
    const req = await lockRequest(tx, a.siteId, requestId);
    if (req.requestedBy === a.userId) throw new AppError(403, "self_approval", "You cannot approve or reject your own request. Ask another approver.");
    if (!canTransition(requestTransitions, req.status, decision)) {
      throw conflict("invalid_transition", `A request in status "${req.status}" cannot become "${decision}"`);
    }
    const signed = (await signOffs(tx, a.siteId, [requestId])).get(requestId) ?? [];
    if (decision === "approved") {
      if (signed.includes(a.userId)) throw conflict("already_approved", "You have already approved this request. Another approver must give the next approval.");
      if (signed.length + 1 < req.requiredApprovals) {
        // Not the last approval needed: record it and leave the request waiting (its deadline keeps running).
        await tx.insert(s.approvalSteps).values({ siteId: a.siteId, requestId, decidedBy: a.userId, comment: comment ?? null });
        const current = await getActiveRelease(tx, a.siteId);
        await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "request.signed-off", entityType: "request", entityId: requestId, metadata: { approval: signed.length + 1, of: req.requiredApprovals }, configVersion: current?.version, requestId: a.requestId });
        return toRequest(req, (await linesFor(tx, a.siteId, [requestId])).get(requestId) ?? [], await activeConfig(tx, a.siteId), [...signed, a.userId]);
      }
    }
    await tx.insert(s.approvals).values({ siteId: a.siteId, requestId, decision, decidedBy: a.userId, comment: comment ?? null });
    const [updated] = await tx.update(s.requests).set({ status: decision, updatedAt: new Date(), statusChangedAt: new Date() }).where(and(eq(s.requests.id, requestId), eq(s.requests.status, "submitted"))).returning();
    if (!updated) throw conflict("invalid_transition", "Request changed concurrently");
    const active = await getActiveRelease(tx, a.siteId);
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: `request.${decision}`, entityType: "request", entityId: requestId, configVersion: active?.version, requestId: a.requestId });
    return toRequest(updated, (await linesFor(tx, a.siteId, [requestId])).get(requestId) ?? [], await activeConfig(tx, a.siteId), signed);
  });
}

/** Runs `fn` at most once per (site, key). A replay returns the stored response; a changed payload is rejected. */
export async function idempotent<T>(tx: Tx, a: Actor, key: string, operation: string, payload: unknown, fn: () => Promise<T>): Promise<{ value: T; replayed: boolean }> {
  const requestHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const inserted = await tx.insert(s.idempotencyKeys).values({ siteId: a.siteId, key, operation, requestHash }).onConflictDoNothing().returning();
  if (inserted.length === 0) {
    // The concurrent first attempt has committed (the conflicting insert blocks until it does).
    const [existing] = await tx.select().from(s.idempotencyKeys).where(and(eq(s.idempotencyKeys.siteId, a.siteId), eq(s.idempotencyKeys.key, key)));
    if (!existing || existing.requestHash !== requestHash || existing.operation !== operation) {
      throw new AppError(422, "idempotency_key_reuse", "Idempotency-Key was already used for a different request");
    }
    return { value: existing.responseBody as T, replayed: true };
  }
  const value = await fn();
  await tx.update(s.idempotencyKeys).set({ responseStatus: 201, responseBody: value as object }).where(and(eq(s.idempotencyKeys.siteId, a.siteId), eq(s.idempotencyKeys.key, key)));
  return { value, replayed: false };
}

/**
 * Allocates stock to an APPROVED request atomically:
 * lock request row -> verify status -> conditional decrement (never below zero) -> assignment + ledger -> status.
 * Any failure rolls back every step. Retrying with the same Idempotency-Key cannot allocate twice.
 */
export async function assignMaterial(db: Database, a: Actor, requestId: string, idempotencyKey: string): Promise<{ assignment: Assignment; replayed: boolean }> {
  return db.withTenant(scope(a), async (tx) => {
    const { value, replayed } = await idempotent(tx, a, idempotencyKey, "assignment.create", { requestId }, async () => {
      const req = await lockRequest(tx, a.siteId, requestId);
      if (!canTransition(requestTransitions, req.status, "assigned")) {
        throw conflict("invalid_transition", `Only approved requests can be assigned (current status: ${req.status})`);
      }
      const lines = (await linesFor(tx, a.siteId, [requestId])).get(requestId) ?? [];
      // Lock inventory rows in ascending item_id order so concurrent multi-line requests cannot deadlock.
      const itemIds = lines.map((l) => l.itemId);
      const locked = await tx
        .select({ id: s.inventoryItems.id, onHand: s.inventoryItems.onHand })
        .from(s.inventoryItems)
        .where(and(eq(s.inventoryItems.siteId, a.siteId), inArray(s.inventoryItems.id, itemIds)))
        .orderBy(asc(s.inventoryItems.id))
        .for("update");
      const onHand = new Map(locked.map((r) => [r.id, r.onHand]));
      for (const l of lines) {
        const have = onHand.get(l.itemId) ?? 0;
        if (have < l.quantity) throw new InsufficientStock(have, l.quantity);
      }
      const active = await getActiveRelease(tx, a.siteId);
      const configVersion = active?.version ?? null;
      const total = lines.reduce((n, l) => n + l.quantity, 0);
      const [assignment] = await tx.insert(s.assignments).values({ siteId: a.siteId, requestId, quantity: total, assignedBy: a.userId, configVersion }).returning();
      for (const l of lines) {
        const [item] = await tx
          .update(s.inventoryItems)
          .set({ onHand: sql`${s.inventoryItems.onHand} - ${l.quantity}`, updatedAt: new Date() })
          .where(and(eq(s.inventoryItems.id, l.itemId), eq(s.inventoryItems.siteId, a.siteId), gte(s.inventoryItems.onHand, l.quantity)))
          .returning();
        if (!item) throw new InsufficientStock(onHand.get(l.itemId) ?? 0, l.quantity);
        await tx.insert(s.stockLedger).values({ siteId: a.siteId, itemId: l.itemId, delta: -l.quantity, balanceAfter: item.onHand, reason: "assignment", refType: "request_line", refId: l.id, actorId: a.userId, configVersion });
      }
      await tx.update(s.requests).set({ status: "assigned", updatedAt: new Date(), statusChangedAt: new Date() }).where(eq(s.requests.id, requestId));
      await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "assignment.created", entityType: "assignment", entityId: assignment!.id, metadata: { requestId, quantity: total, lines: lines.length }, configVersion: configVersion ?? undefined, requestId: a.requestId });
      return toAssignment(assignment!, lines);
    });
    return { assignment: value, replayed };
  });
}

export async function recordConsumption(db: Database, a: Actor, assignmentId: string, quantity: number): Promise<ConsumptionRecord> {
  return db.withTenant(scope(a), async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${assignmentId}))`);
    const [assignment] = await tx.select().from(s.assignments).where(and(eq(s.assignments.siteId, a.siteId), eq(s.assignments.id, assignmentId)));
    if (!assignment) throw notFound("Assignment not found");
    const [{ used } = { used: 0 }] = await tx.select({ used: sql<number>`coalesce(sum(${s.consumptionRecords.quantity}), 0)::int` }).from(s.consumptionRecords).where(eq(s.consumptionRecords.assignmentId, assignmentId));
    // Units already sent back (or waiting for inspection) can no longer be consumed.
    const returned = sumQuantity(await openReturns(tx, a.siteId, assignmentId));
    if (used + returned + quantity > assignment.quantity) {
      throw conflict("over_consumption", `Only ${assignment.quantity - used - returned} unit(s) remain unconsumed on this assignment`);
    }
    const [row] = await tx.insert(s.consumptionRecords).values({ siteId: a.siteId, assignmentId, quantity, recordedBy: a.userId }).returning();
    if (used + returned + quantity === assignment.quantity) await markFulfilled(tx, assignment.requestId);
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "consumption.recorded", entityType: "consumption", entityId: row!.id, metadata: { assignmentId, quantity }, configVersion: (await getActiveRelease(tx, a.siteId))?.version, requestId: a.requestId });
    return toConsumption(row!);
  });
}

export async function reconcileStock(db: Database, a: Actor) {
  return db.withTenant(scope(a), async (tx) => {
    const rows = await tx.execute<{ item_id: string; sku: string; on_hand: number; ledger_sum: number; reconciled: boolean }>(sql`select item_id, sku, on_hand, ledger_sum, reconciled from stock_reconciliation where site_id = ${a.siteId} order by sku`);
    return rows.rows;
  });
}

// ---------------------------------------------------------------- returns (Feature 3)

export async function listReturns(db: Database, a: Actor, page: number, pageSize: number): Promise<PaginatedResponse<ReturnRecord>> {
  return db.withTenant(scope(a), async (tx) => {
    const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(s.returnRecords).where(eq(s.returnRecords.siteId, a.siteId));
    const rows = await tx.select().from(s.returnRecords).where(eq(s.returnRecords.siteId, a.siteId)).orderBy(desc(s.returnRecords.createdAt)).limit(pageSize).offset((page - 1) * pageSize);
    const lineIds = rows.flatMap((r) => (r.requestLineId ? [r.requestLineId] : []));
    const items = lineIds.length
      ? await tx
          .select({ lineId: s.requestLines.id, sku: s.inventoryItems.sku, name: s.inventoryItems.name })
          .from(s.requestLines)
          .innerJoin(s.inventoryItems, eq(s.inventoryItems.id, s.requestLines.itemId))
          .where(and(eq(s.requestLines.siteId, a.siteId), inArray(s.requestLines.id, lineIds)))
      : [];
    const byLine = new Map(items.map((i) => [i.lineId, i]));
    const cfg = await activeConfig(tx, a.siteId);
    return { items: rows.map((r) => toReturn(r, byLine.get(r.requestLineId ?? ""), cfg)), page, pageSize, total };
  });
}

const sumQuantity = (rows: { quantity: number }[]) => rows.reduce((n, r) => n + r.quantity, 0);

/** Returns that still count against an assignment (everything not rejected). */
const openReturns = (tx: Tx, siteId: string, assignmentId: string) =>
  tx.select().from(s.returnRecords).where(and(eq(s.returnRecords.siteId, siteId), eq(s.returnRecords.assignmentId, assignmentId), ne(s.returnRecords.status, "rejected")));

const markFulfilled = (tx: Tx, requestId: string) =>
  tx.update(s.requests).set({ status: "fulfilled", updatedAt: new Date(), statusChangedAt: new Date() }).where(and(eq(s.requests.id, requestId), eq(s.requests.status, "assigned")));

export async function createReturn(db: Database, a: Actor, input: { assignmentId: string; requestLineId?: string | undefined; quantity: number; extras?: Record<string, unknown> | undefined }): Promise<ReturnRecord> {
  return db.withTenant(scope(a), async (tx) => {
    // Same lock as consumption, so concurrent returns and usage cannot both claim the same units.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.assignmentId}))`);
    const [assignment] = await tx.select().from(s.assignments).where(and(eq(s.assignments.siteId, a.siteId), eq(s.assignments.id, input.assignmentId)));
    if (!assignment) throw notFound("Assignment not found");
    const lines = (await linesFor(tx, a.siteId, [assignment.requestId])).get(assignment.requestId) ?? [];
    if (!input.requestLineId && lines.length > 1) throw new AppError(422, "line_required", "This assignment has several items. Choose which one is being returned.");
    const line = input.requestLineId ? lines.find((l) => l.id === input.requestLineId) : lines[0];
    if (!line) throw notFound("That item is not part of this assignment");
    const earlier = await openReturns(tx, a.siteId, assignment.id);
    const [{ used } = { used: 0 }] = await tx.select({ used: sql<number>`coalesce(sum(${s.consumptionRecords.quantity}), 0)::int` }).from(s.consumptionRecords).where(eq(s.consumptionRecords.assignmentId, assignment.id));
    const onThisLine = sumQuantity(earlier.filter((r) => (r.requestLineId ?? lines[0]!.id) === line.id));
    const available = Math.max(0, Math.min(line.quantity - onThisLine, assignment.quantity - used - sumQuantity(earlier)));
    if (input.quantity > available) {
      throw conflict("invalid_quantity", `Only ${available} unit(s) of ${line.sku} can still be returned from this assignment`);
    }
    const cfg = await activeConfig(tx, a.siteId);
    const extras = cfg ? validateExtras(cfg, "return", input.extras, { requireAll: true }) : {};
    const [row] = await tx.insert(s.returnRecords).values({
      extras,
      siteId: a.siteId,
      assignmentId: input.assignmentId,
      requestLineId: line.id,
      quantity: input.quantity,
      status: "initiated",
      createdBy: a.userId,
    }).returning();
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "return.initiated", entityType: "return", entityId: row!.id, metadata: { assignmentId: input.assignmentId, quantity: input.quantity }, requestId: a.requestId });
    return toReturn(row!, line, cfg);
  });
}

export async function updateReturnStatus(db: Database, a: Actor, returnId: string, toStatus: ReturnStatus): Promise<ReturnRecord> {
  return db.withTenant(scope(a), async (tx) => {
    const [ret] = await tx.select().from(s.returnRecords).where(and(eq(s.returnRecords.siteId, a.siteId), eq(s.returnRecords.id, returnId))).for("update");
    if (!ret) throw notFound("Return record not found");
    if (!canTransition(returnTransitions, ret.status, toStatus)) {
      throw conflict("invalid_transition", `A return in status "${ret.status}" cannot become "${toStatus}"`);
    }
    if (toStatus === "restocked") {
      const [assignment] = await tx.select().from(s.assignments).where(and(eq(s.assignments.siteId, a.siteId), eq(s.assignments.id, ret.assignmentId)));
      if (!assignment) throw notFound("Associated assignment not found");
      const lines = (await linesFor(tx, a.siteId, [assignment.requestId])).get(assignment.requestId) ?? [];
      const targetItemId = (ret.requestLineId ? lines.find((l) => l.id === ret.requestLineId) : lines[0])?.itemId;
      if (!targetItemId) throw notFound("Associated request line item not found");
      const [item] = await tx
        .update(s.inventoryItems)
        .set({ onHand: sql`${s.inventoryItems.onHand} + ${ret.quantity}`, updatedAt: new Date() })
        .where(and(eq(s.inventoryItems.id, targetItemId), eq(s.inventoryItems.siteId, a.siteId)))
        .returning();
      if (!item) throw notFound("Associated inventory item not found");
      await tx.insert(s.stockLedger).values({
        siteId: a.siteId,
        itemId: targetItemId,
        delta: ret.quantity,
        balanceAfter: item.onHand,
        reason: "return-restock",
        refType: "return",
        refId: ret.id,
        actorId: a.userId,
      });
    }
    const [updated] = await tx.update(s.returnRecords).set({ status: toStatus, updatedAt: new Date() }).where(and(eq(s.returnRecords.siteId, a.siteId), eq(s.returnRecords.id, returnId))).returning();
    if (toStatus === "restocked") {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ret.assignmentId}))`);
      const [assignment] = await tx.select().from(s.assignments).where(eq(s.assignments.id, ret.assignmentId));
      const [{ used } = { used: 0 }] = await tx.select({ used: sql<number>`coalesce(sum(${s.consumptionRecords.quantity}), 0)::int` }).from(s.consumptionRecords).where(eq(s.consumptionRecords.assignmentId, ret.assignmentId));
      const restocked = sumQuantity((await openReturns(tx, a.siteId, ret.assignmentId)).filter((r) => r.status === "restocked"));
      if (assignment && used + restocked >= assignment.quantity) await markFulfilled(tx, assignment.requestId);
    }
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: `return.${toStatus}`, entityType: "return", entityId: returnId, requestId: a.requestId });
    return toReturn(updated!, undefined, await activeConfig(tx, a.siteId));
  });
}

// ---------------------------------------------------------------- repairs (Feature 2)

export async function listRepairs(db: Database, a: Actor, page: number, pageSize: number): Promise<PaginatedResponse<RepairRecord>> {
  return db.withTenant(scope(a), async (tx) => {
    const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(s.repairRecords).where(eq(s.repairRecords.siteId, a.siteId));
    const rows = await tx.select().from(s.repairRecords).where(eq(s.repairRecords.siteId, a.siteId)).orderBy(desc(s.repairRecords.createdAt)).limit(pageSize).offset((page - 1) * pageSize);
    const cfg = await activeConfig(tx, a.siteId);
    return { items: rows.map((r) => toRepair(r, cfg)), page, pageSize, total };
  });
}

export async function createRepair(db: Database, a: Actor, input: { boardSerial: string; customerName?: string | undefined; customerContact?: string | undefined; fault?: string | undefined; extras?: Record<string, unknown> | undefined }): Promise<RepairRecord> {
  return db.withTenant(scope(a), async (tx) => {
    const active = await getActiveRelease(tx, a.siteId);
    if (!active) throw conflict("no_active_release", "Site has no active configuration release");
    const [existing] = await tx.select().from(s.repairRecords).where(and(eq(s.repairRecords.siteId, a.siteId), eq(s.repairRecords.boardSerial, input.boardSerial)));
    if (existing) throw conflict("duplicate_serial", `A repair record for board serial "${input.boardSerial}" already exists`);
    const cfg = parseStoredConfig(active.configuration);
    const extras = validateExtras(cfg, "repair", input.extras, { requireAll: true });
    const [row] = await tx.insert(s.repairRecords).values({
      extras,
      customerName: input.customerName || null,
      customerContact: input.customerContact || null,
      fault: input.fault || null,
      needsApproval: true,
      createdBy: a.userId,
      siteId: a.siteId,
      boardSerial: input.boardSerial,
      status: "received",
      technicianId: a.userId,
      releaseVersion: active.version,
    }).returning();
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: "repair.received", entityType: "repair", entityId: row!.id, metadata: { boardSerial: input.boardSerial }, requestId: a.requestId });
    return toRepair(row!, cfg);
  });
}

export async function updateRepairStatus(db: Database, a: Actor, repairId: string, toStatus: RepairStatus): Promise<RepairRecord> {
  return db.withTenant(scope(a), async (tx) => {
    const [rep] = await tx.select().from(s.repairRecords).where(and(eq(s.repairRecords.siteId, a.siteId), eq(s.repairRecords.id, repairId))).for("update");
    if (!rep) throw notFound("Repair record not found");
    if (!canTransition(repairTransitions, rep.status, toStatus)) {
      throw conflict("invalid_transition", `A repair in status "${rep.status}" cannot become "${toStatus}"`);
    }
    if (toStatus === "repairing" && rep.needsApproval && !rep.approvedAt) {
      throw conflict("approval_needed", "This job must be approved before repair starts");
    }
    const [updated] = await tx.update(s.repairRecords).set({
      status: toStatus,
      technicianId: a.userId,
      updatedAt: new Date(),
    }).where(and(eq(s.repairRecords.siteId, a.siteId), eq(s.repairRecords.id, repairId))).returning();
    await recordAudit(tx, { siteId: a.siteId, actorId: a.userId, action: `repair.${toStatus}`, entityType: "repair", entityId: repairId, requestId: a.requestId });
    return toRepair(updated!, await activeConfig(tx, a.siteId));
  });
}

// ---------------------------------------------------------------- Analytics & Hub Overview

export async function getStockSummary(db: Database, a: Actor): Promise<StockSummary> {
  return db.withTenant(scope(a), async (tx) => {
    const [{ totalItems = 0 } = {}] = await tx.select({ totalItems: count() }).from(s.inventoryItems).where(eq(s.inventoryItems.siteId, a.siteId));
    const [{ belowReorder = 0 } = {}] = await tx.select({ belowReorder: count() }).from(s.inventoryItems).where(and(eq(s.inventoryItems.siteId, a.siteId), sql`${s.inventoryItems.onHand} <= ${s.inventoryItems.reorderLevel}`));
    return {
      totalItems: Number(totalItems),
      belowReorderLevel: Number(belowReorder),
      source: "database",
    };
  });
}

export async function getHubOverview(db: Database, userId: string): Promise<HubOverviewResponse> {
  const [user] = await db.withoutTenant((tx) => tx.select().from(s.users).where(eq(s.users.id, userId)));
  if (!user) throw notFound("User not found");

  const siteRows = await db.withUser(userId, async (tx) => {
    return user.isPlatformAdmin
      ? tx.select({ id: s.sites.id, name: s.sites.name, slug: s.sites.slug }).from(s.sites).where(eq(s.sites.isSystem, false))
      : tx
          .select({ id: s.sites.id, name: s.sites.name, slug: s.sites.slug })
          .from(s.userSiteRoles)
          .innerJoin(s.sites, eq(s.sites.id, s.userSiteRoles.siteId))
          .where(and(eq(s.userSiteRoles.userId, userId), eq(s.sites.isSystem, false)));
  });

  const uniqueSitesMap = new Map<string, { id: string; name: string; slug: string }>();
  for (const r of siteRows) uniqueSitesMap.set(r.id, r);
  const sites = Array.from(uniqueSitesMap.values());
  if (sites.length === 0) {
    return {
      totals: { sites: 0, inventoryItems: 0, stockUnits: 0, pendingRequests: 0, pendingApprovals: 0, outstandingAssignments: 0 },
      sites: [],
    };
  }

  const siteList = await Promise.all(
    sites.map(async (site) => {
      return db.withTenant({ siteId: site.id, userId }, async (tx) => {
        const [{ items = 0 } = {}] = await tx
          .select({ items: count() })
          .from(s.inventoryItems)
          .where(eq(s.inventoryItems.siteId, site.id));
        const [{ units = 0 } = {}] = await tx
          .select({ units: sql`coalesce(sum(${s.inventoryItems.onHand}), 0)::float` })
          .from(s.inventoryItems)
          .where(eq(s.inventoryItems.siteId, site.id));
        const reqs = await tx
          .select({ status: s.requests.status, n: count() })
          .from(s.requests)
          .where(eq(s.requests.siteId, site.id))
          .groupBy(s.requests.status);
        const [extra] = (
          await tx.execute<{ low: number; repairs: number }>(sql`select
            (select count(*)::int from inventory_items where site_id = ${site.id} and reorder_level > 0 and on_hand <= reorder_level) as low,
            (select count(*)::int from repair_records where site_id = ${site.id} and status not in ('completed', 'scrapped')) as repairs`)
        ).rows;
        const slaHours = approvalSettings(await activeConfig(tx, site.id)).slaHours;
        const [{ overdue = 0 } = {}] =
          typeof slaHours === "number" && slaHours > 0
            ? await tx
                .select({ overdue: count() })
                .from(s.requests)
                .where(and(eq(s.requests.siteId, site.id), eq(s.requests.status, "submitted"), sql`${s.requests.statusChangedAt} < now() - make_interval(secs => ${slaHours * 3600})`))
            : [];
        const [{ asgs = 0 } = {}] = await tx
          .select({ asgs: count() })
          .from(s.assignments)
          .where(eq(s.assignments.siteId, site.id));

        let pendingRequests = 0;
        let pendingApprovals = 0;
        for (const r of reqs) {
          if (["submitted", "draft"].includes(r.status)) pendingRequests += Number(r.n);
          if (r.status === "submitted") pendingApprovals += Number(r.n);
        }

        return {
          siteId: site.id,
          name: site.name,
          slug: site.slug,
          inventoryItems: Number(items),
          stockUnits: Number(units),
          pendingRequests,
          pendingApprovals,
          outstandingAssignments: Number(asgs),
          lowStock: extra?.low ?? 0,
          openRepairs: extra?.repairs ?? 0,
          overdueApprovals: Number(overdue),
        };
      });
    }),
  );

  const sum = (k: "inventoryItems" | "stockUnits" | "pendingRequests" | "pendingApprovals" | "outstandingAssignments") =>
    siteList.reduce((acc, cur) => acc + cur[k], 0);

  return {
    totals: {
      sites: siteList.length,
      inventoryItems: sum("inventoryItems"),
      stockUnits: sum("stockUnits"),
      pendingRequests: sum("pendingRequests"),
      pendingApprovals: sum("pendingApprovals"),
      outstandingAssignments: sum("outstandingAssignments"),
    },
    sites: siteList,
  };
}

export async function generateInventoryExcel(db: Database, a: Actor): Promise<Buffer> {
  return db.withTenant(scope(a), async (tx) => {
    const items = await tx.select().from(s.inventoryItems).where(eq(s.inventoryItems.siteId, a.siteId)).orderBy(s.inventoryItems.sku);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "OpsHub Platform";
    workbook.created = new Date();
    const sheet = workbook.addWorksheet("Inventory");
    sheet.columns = [
      { header: "SKU", key: "sku", width: 18 },
      { header: "Item Name", key: "name", width: 32 },
      { header: "Unit", key: "unit", width: 12 },
      { header: "On Hand", key: "onHand", width: 14 },
      { header: "Reorder Level", key: "reorderLevel", width: 16 },
      { header: "Reorder Status", key: "status", width: 18 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const item of items) {
      const sanitize = (val: string) => (/^[=+\-@\t\r]/.test(val) ? `'${val}` : val);
      sheet.addRow({
        sku: sanitize(item.sku),
        name: sanitize(item.name),
        unit: sanitize(item.unit),
        onHand: item.onHand,
        reorderLevel: item.reorderLevel,
        status: item.onHand <= item.reorderLevel ? "REORDER NEEDED" : "OK",
      });
    }
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  });
}

// ---------------------------------------------------------------- Cross-site Search

export async function searchCrossSite(db: Database, userId: string, query: string): Promise<SearchResultItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const pattern = `%${trimmed}%`;

  const [user] = await db.withoutTenant((tx) => tx.select().from(s.users).where(eq(s.users.id, userId)));
  if (!user) throw notFound("User not found");

  const siteRows = await db.withUser(userId, async (tx) => {
    return user.isPlatformAdmin
      ? tx.select({ id: s.sites.id, name: s.sites.name, slug: s.sites.slug }).from(s.sites).where(eq(s.sites.isSystem, false))
      : tx
          .select({ id: s.sites.id, name: s.sites.name, slug: s.sites.slug })
          .from(s.userSiteRoles)
          .innerJoin(s.sites, eq(s.sites.id, s.userSiteRoles.siteId))
          .where(and(eq(s.userSiteRoles.userId, userId), eq(s.sites.isSystem, false)));
  });

  const siteMap = new Map<string, { name: string; slug: string }>();
  for (const sRow of siteRows) siteMap.set(sRow.id, { name: sRow.name, slug: sRow.slug });
  const siteIds = Array.from(siteMap.keys());
  if (siteIds.length === 0) return [];

  const results: SearchResultItem[] = [];

  for (const sId of siteIds) {
    const siteInfo = siteMap.get(sId)!;
    await db.withTenant({ siteId: sId, userId }, async (tx) => {
      // 1. Inventory Items
      const items = await tx
        .select({ id: s.inventoryItems.id, sku: s.inventoryItems.sku, name: s.inventoryItems.name, onHand: s.inventoryItems.onHand })
        .from(s.inventoryItems)
        .where(and(eq(s.inventoryItems.siteId, sId), or(ilike(s.inventoryItems.name, pattern), ilike(s.inventoryItems.sku, pattern))))
        .limit(10);
      for (const item of items) {
        results.push({
          id: item.id,
          siteId: sId,
          siteSlug: siteInfo.slug,
          siteName: siteInfo.name,
          module: "inventory",
          title: item.name,
          subtitle: `SKU: ${item.sku} · On Hand: ${item.onHand}`,
          route: `/s/${siteInfo.slug}/inventory?highlight=${item.id}`,
        });
      }

      // 2. Requests
      const reqs = await tx
        .select({ id: s.requests.id, status: s.requests.status, note: s.requests.note, releaseVersion: s.requests.releaseVersion })
        .from(s.requests)
        .where(and(eq(s.requests.siteId, sId), or(ilike(s.requests.note, pattern), ilike(s.requests.status, pattern))))
        .limit(10);
      for (const r of reqs) {
        results.push({
          id: r.id,
          siteId: sId,
          siteSlug: siteInfo.slug,
          siteName: siteInfo.name,
          module: "requests",
          title: `Request #${r.id.slice(0, 8)}`,
          subtitle: `Status: ${r.status.toUpperCase()} · Release: v${r.releaseVersion}${r.note ? ` · ${r.note}` : ""}`,
          route: `/s/${siteInfo.slug}/requests?highlight=${r.id}`,
        });
      }

      // 3. Repairs
      const repairs = await tx
        .select({ id: s.repairRecords.id, boardSerial: s.repairRecords.boardSerial, status: s.repairRecords.status })
        .from(s.repairRecords)
        .where(and(eq(s.repairRecords.siteId, sId), or(ilike(s.repairRecords.boardSerial, pattern), ilike(s.repairRecords.status, pattern))))
        .limit(10);
      for (const rep of repairs) {
        results.push({
          id: rep.id,
          siteId: sId,
          siteSlug: siteInfo.slug,
          siteName: siteInfo.name,
          module: "repairs",
          title: `PCB Serial: ${rep.boardSerial}`,
          subtitle: `Repair Status: ${rep.status.toUpperCase()}`,
          route: `/s/${siteInfo.slug}/pcb-repair?highlight=${rep.id}`,
        });
      }

      // 4. Returns
      const returns = await tx
        .select({ id: s.returnRecords.id, status: s.returnRecords.status, quantity: s.returnRecords.quantity })
        .from(s.returnRecords)
        .where(and(eq(s.returnRecords.siteId, sId), ilike(s.returnRecords.status, pattern)))
        .limit(10);
      for (const ret of returns) {
        results.push({
          id: ret.id,
          siteId: sId,
          siteSlug: siteInfo.slug,
          siteName: siteInfo.name,
          module: "returns",
          title: `Return #${ret.id.slice(0, 8)}`,
          subtitle: `Quantity: ${ret.quantity} · Status: ${ret.status.toUpperCase()}`,
          route: `/s/${siteInfo.slug}/returns?highlight=${ret.id}`,
        });
      }
    });
  }

  return results.slice(0, 40);
}
