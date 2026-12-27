ALTER TABLE "return_records" ADD COLUMN IF NOT EXISTS "extras" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "repair_records" ADD COLUMN IF NOT EXISTS "extras" jsonb DEFAULT '{}'::jsonb NOT NULL;
