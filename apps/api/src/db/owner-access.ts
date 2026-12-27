/**
 * Bootstrap writes (seed, baseline sites) cross tenants. A superuser skips RLS, but managed databases
 * (Render, Neon, ...) only give us the table OWNER, which FORCE ROW LEVEL SECURITY also restricts.
 *
 * Run the returned statements INSIDE one transaction, around the writes. The ALTERs hold an exclusive
 * lock until COMMIT, so no other session ever sees the tables unforced, and a failure rolls them back.
 * RLS itself stays enabled throughout for every non-owner role.
 */
const statements = (tables: readonly string[], mode: "NO FORCE" | "FORCE"): string =>
  tables.map((t) => `ALTER TABLE ${t} ${mode} ROW LEVEL SECURITY`).join("; ");

export const allowOwnerWrites = (tables: readonly string[]): string => statements(tables, "NO FORCE");
export const restoreForcedRls = (tables: readonly string[]): string => statements(tables, "FORCE");

export const SITE_TABLES = ["sites", "user_site_roles", "site_releases", "site_active_releases"] as const;
export const TENANT_TABLES = [
  "inventory_items",
  "stock_ledger",
  "requests",
  "request_lines",
  "approvals",
  "approval_steps",
  "assignments",
  "consumption_records",
  "return_records",
  "repair_records",
  "repair_parts",
  "audit_events",
] as const;
