ALTER TYPE "ledger_reason" ADD VALUE IF NOT EXISTS 'transfer';
--> statement-breakpoint
ALTER TYPE "ledger_reason" ADD VALUE IF NOT EXISTS 'repair';
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "customer_name" text;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "customer_contact" text;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "fault" text;
--> statement-breakpoint
-- Jobs made before approvals existed do not need one.
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "needs_approval" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "created_by" uuid REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "approved_by" uuid REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "repair_parts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "site_id" uuid NOT NULL,
  "repair_id" uuid NOT NULL REFERENCES "repair_records"("id") ON DELETE restrict,
  "item_id" uuid NOT NULL,
  "quantity" integer NOT NULL CHECK ("quantity" > 0),
  "used_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict,
  "used_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "repair_parts_item_same_site_fk" FOREIGN KEY ("site_id", "item_id") REFERENCES "inventory_items" ("site_id", "id")
);
--> statement-breakpoint
ALTER TABLE repair_parts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE repair_parts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON repair_parts;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON repair_parts USING (site_id = app_site_id()) WITH CHECK (site_id = app_site_id());
--> statement-breakpoint
DO $$ BEGIN
  GRANT SELECT, INSERT ON repair_parts TO opshub_app;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
