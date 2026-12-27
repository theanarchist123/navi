ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "required_approvals" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
-- Sign-offs that do not yet settle a request. The final decision is still the single row in "approvals".
CREATE TABLE IF NOT EXISTS "approval_steps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "site_id" uuid NOT NULL,
  "request_id" uuid NOT NULL,
  "decided_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict,
  "comment" text,
  "decided_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "approval_steps_person_uq" UNIQUE ("request_id", "decided_by"),
  CONSTRAINT "approval_steps_request_same_site_fk" FOREIGN KEY ("site_id", "request_id") REFERENCES "requests" ("site_id", "id")
);
--> statement-breakpoint
ALTER TABLE approval_steps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE approval_steps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON approval_steps;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON approval_steps USING (site_id = app_site_id()) WITH CHECK (site_id = app_site_id());
--> statement-breakpoint
DO $$ BEGIN
  GRANT SELECT, INSERT ON approval_steps TO opshub_app;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
