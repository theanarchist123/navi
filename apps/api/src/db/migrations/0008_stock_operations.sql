-- Goods received and stock corrections carry a note; a return records WHICH request line it gives back.
ALTER TYPE "ledger_reason" ADD VALUE IF NOT EXISTS 'receipt';
--> statement-breakpoint
ALTER TABLE "stock_ledger" ADD COLUMN IF NOT EXISTS "note" text;
--> statement-breakpoint
-- Nullable: returns created before this migration did not record a line.
ALTER TABLE "return_records" ADD COLUMN IF NOT EXISTS "request_line_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "return_records" ADD CONSTRAINT "returns_line_same_site_fk" FOREIGN KEY ("site_id","request_line_id") REFERENCES "public"."request_lines"("site_id","id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
