import { z } from "zod";
import { isoTimestamp, uuid } from "../common/index.js";
import {
  repairStatusSchema,
  returnStatusSchema,
  workflowStatusSchema,
} from "../workflows/index.js";

export const stockItemSchema = z.object({
  id: uuid,
  siteId: uuid,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  onHand: z.number().int().min(0),
  reorderLevel: z.number().int().min(0),
  extras: z.record(z.string(), z.unknown()).default({}),
  /** Values of the site's calculated fields for this item. */
  calculated: z.array(z.object({ id: z.string(), label: z.string(), value: z.union([z.number(), z.string(), z.boolean()]) })).optional(),
  updatedAt: isoTimestamp,
});
export type StockItem = z.infer<typeof stockItemSchema>;

export const requestLineSchema = z.object({
  id: uuid,
  itemId: uuid,
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int().min(1),
  extras: z.record(z.string(), z.unknown()).default({}),
});
export type RequestLine = z.infer<typeof requestLineSchema>;

export const requestRecordSchema = z.object({
  id: uuid,
  siteId: uuid,
  lines: z.array(requestLineSchema).default([]),
  status: workflowStatusSchema,
  requestedBy: uuid,
  requestedByName: z.string().optional(),
  /** Configuration release version under which this request was created. */
  releaseVersion: z.number().int(),
  createdAt: isoTimestamp,
  statusChangedAt: isoTimestamp.optional(),
  ageSeconds: z.number().int().min(0).default(0),
  requiredApprovals: z.number().int().min(1).optional(),
  /** People who have approved so far while the request still waits for another approval. */
  signedOffBy: z.array(uuid).optional(),
  /** Set while the request waits for a decision and the site has a deadline configured. */
  dueAt: isoTimestamp.nullable().optional(),
  remindAt: isoTimestamp.nullable().optional(),
});
export type RequestRecord = z.infer<typeof requestRecordSchema>;

export const approvedRequestSchema = requestRecordSchema.extend({
  status: z.literal("approved"),
  approvedBy: uuid,
  approvedAt: isoTimestamp,
});
export type ApprovedRequest = z.infer<typeof approvedRequestSchema>;

export const assignmentSchema = z.object({
  id: uuid,
  siteId: uuid,
  requestId: uuid,
  quantity: z.number().int().min(1),
  configVersion: z.number().int().nullable().default(null),
  lines: z.array(requestLineSchema.omit({ extras: true })).default([]),
  assignedBy: uuid,
  createdAt: isoTimestamp,
  /** Units used so far, and units sent back or awaiting inspection. */
  consumed: z.number().int().min(0).optional(),
  returned: z.number().int().min(0).optional(),
});
export type Assignment = z.infer<typeof assignmentSchema>;

export const consumptionRecordSchema = z.object({
  id: uuid,
  siteId: uuid,
  assignmentId: uuid,
  quantity: z.number().int().min(1),
  recordedBy: uuid,
  createdAt: isoTimestamp,
});
export type ConsumptionRecord = z.infer<typeof consumptionRecordSchema>;

export const returnRecordSchema = z.object({
  id: uuid,
  siteId: uuid,
  assignmentId: uuid,
  requestLineId: uuid.nullable().default(null),
  sku: z.string().nullable().default(null),
  name: z.string().nullable().default(null),
  quantity: z.number().int().min(1),
  status: returnStatusSchema,
  extras: z.record(z.string(), z.unknown()).optional(),
  createdAt: isoTimestamp,
});
export type ReturnRecord = z.infer<typeof returnRecordSchema>;

export const repairRecordSchema = z.object({
  id: uuid,
  siteId: uuid,
  boardSerial: z.string(),
  extras: z.record(z.string(), z.unknown()).optional(),
  customerName: z.string().nullable().optional(),
  customerContact: z.string().nullable().optional(),
  fault: z.string().nullable().optional(),
  needsApproval: z.boolean().optional(),
  createdBy: uuid.nullable().optional(),
  approvedAt: isoTimestamp.nullable().optional(),
  status: repairStatusSchema,
  createdAt: isoTimestamp,
});
export type RepairRecord = z.infer<typeof repairRecordSchema>;

// ---- request payloads (shared by API validation and frontend forms) ----

export const createRequestLinePayloadSchema = z.object({
  itemId: uuid,
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(1_000_000),
  extras: z.record(z.string(), z.unknown()).optional(),
});
export type CreateRequestLinePayload = z.infer<typeof createRequestLinePayloadSchema>;

export const legacyCreateRequestPayloadSchema = z.object({
  itemId: uuid,
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(1_000_000),
  note: z.string().max(500).optional(),
});

export const standardCreateRequestPayloadSchema = z.object({
  lines: z
    .array(createRequestLinePayloadSchema)
    .min(1, "Add at least one item")
    .max(50)
    .refine((ls) => new Set(ls.map((l) => l.itemId)).size === ls.length, "Each item can appear only once"),
  note: z.string().max(500).optional(),
});
export type StandardCreateRequestPayload = z.infer<typeof standardCreateRequestPayloadSchema>;

export const createRequestPayloadSchema = z.union([
  standardCreateRequestPayloadSchema,
  legacyCreateRequestPayloadSchema,
]);
export type CreateRequestPayload = z.infer<typeof createRequestPayloadSchema>;

const itemName = z.string().trim().min(1, "Name is required").max(200);
const itemUnit = z.string().trim().min(1, "Unit is required").max(20);
const reorderLevel = z.number().int().min(0).max(1_000_000_000);
const extras = z.record(z.string(), z.unknown());

export const createItemPayloadSchema = z.object({
  sku: z.string().trim().min(1, "SKU is required").max(64),
  name: itemName,
  unit: itemUnit.default("each"),
  reorderLevel: reorderLevel.default(0),
  openingQuantity: z.number().int().min(0).max(1_000_000_000).default(0),
  unitCost: z.number().min(0).max(1_000_000_000).optional(),
  extras: extras.optional(),
});
export type CreateItemPayload = z.input<typeof createItemPayloadSchema>;

/** Details and configured fields only. Quantity changes go through receive/adjust so the ledger stays complete. */
export const updateItemPayloadSchema = z
  .object({ name: itemName.optional(), unit: itemUnit.optional(), reorderLevel: reorderLevel.optional(), unitCost: z.number().min(0).max(1_000_000_000).optional(), extras: extras.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
export type UpdateItemPayload = z.infer<typeof updateItemPayloadSchema>;

export const receiveStockPayloadSchema = z.object({
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(1_000_000),
  note: z.string().trim().max(200).optional(),
});
export type ReceiveStockPayload = z.infer<typeof receiveStockPayloadSchema>;

export const adjustStockPayloadSchema = z.object({
  countedQuantity: z.number().int().min(0).max(1_000_000_000),
  note: z.string().trim().min(3, "Give a reason for the correction").max(200),
});
export type AdjustStockPayload = z.infer<typeof adjustStockPayloadSchema>;

export const decideRequestPayloadSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  comment: z.string().max(500).optional(),
});
export type DecideRequestPayload = z.infer<typeof decideRequestPayloadSchema>;

export const createAssignmentPayloadSchema = z.object({ requestId: uuid });
export type CreateAssignmentPayload = z.infer<typeof createAssignmentPayloadSchema>;

export const recordConsumptionPayloadSchema = z.object({
  assignmentId: uuid,
  quantity: z.number().int().min(1).max(1_000_000),
});
export type RecordConsumptionPayload = z.infer<typeof recordConsumptionPayloadSchema>;

// ---- Excel reports (F9) ----

export const MASKED_CELL = "*** CONFIDENTIAL ***";
export const REPORT_MAX_BYTES = 5 * 1024 * 1024;
export const REPORT_MAX_ROWS = 5000;

export const reportColumnSchema = z.object({
  key: z.string(),
  header: z.string(),
  required: z.boolean(),
  masked: z.boolean(),
  /** Export-only columns (calculated) are ignored on import. */
  importable: z.boolean(),
});
export type ReportColumn = z.infer<typeof reportColumnSchema>;

/** What the signed-in user may do with a report, with their role-specific masking already applied. */
export const reportAccessSchema = z.object({
  key: z.string(),
  title: z.string(),
  canExport: z.boolean(),
  canImport: z.boolean(),
  columns: z.array(reportColumnSchema),
});
export type ReportAccess = z.infer<typeof reportAccessSchema>;

export const importRowErrorSchema = z.object({ row: z.number().int(), column: z.string(), message: z.string() });
export type ImportRowError = z.infer<typeof importRowErrorSchema>;

export const importResultSchema = z.object({
  fileName: z.string(),
  rowCount: z.number().int(),
  dryRun: z.boolean(),
  written: z.number().int(),
});
export type ImportResult = z.infer<typeof importResultSchema>;

export const createReturnPayloadSchema = z.object({
  assignmentId: uuid,
  /** Required when the assignment covers more than one item. */
  requestLineId: uuid.optional(),
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(1_000_000),
  extras: z.record(z.string(), z.unknown()).optional(),
});
export type CreateReturnPayload = z.infer<typeof createReturnPayloadSchema>;

export const updateReturnStatusPayloadSchema = z.object({
  status: returnStatusSchema,
});
export type UpdateReturnStatusPayload = z.infer<typeof updateReturnStatusPayloadSchema>;

export const createRepairPayloadSchema = z.object({
  boardSerial: z.string().min(1, "Serial number is required").max(100),
  customerName: z.string().trim().max(120).optional(),
  customerContact: z.string().trim().max(120).optional(),
  fault: z.string().trim().max(500).optional(),
  extras: z.record(z.string(), z.unknown()).optional(),
});
export type CreateRepairPayload = z.infer<typeof createRepairPayloadSchema>;

export const updateRepairStatusPayloadSchema = z.object({
  status: repairStatusSchema,
});
export type UpdateRepairStatusPayload = z.infer<typeof updateRepairStatusPayloadSchema>;

export const transferStockPayloadSchema = z.object({
  toSiteId: uuid,
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(1_000_000),
  note: z.string().trim().max(200).optional(),
});
export type TransferStockPayload = z.infer<typeof transferStockPayloadSchema>;

export const repairPartPayloadSchema = z.object({ itemId: uuid, quantity: z.number().int().min(1).max(1_000_000) });
export type RepairPartPayload = z.infer<typeof repairPartPayloadSchema>;

export interface RepairJob {
  repair: RepairRecord;
  parts: { id: string; sku: string; name: string; quantity: number; usedAt: string }[];
  stock: { id: string; sku: string; name: string; onHand: number; unit: string }[];
}
