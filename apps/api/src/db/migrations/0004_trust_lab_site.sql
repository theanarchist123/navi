-- Reserved system site used by live Trust Console proofs. Hidden from site lists; has no members or releases.
-- FORCE is lifted around the insert because a managed-database owner is not a superuser and would be blocked by RLS.
ALTER TABLE "sites" NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO "sites" ("id", "slug", "name", "is_system") VALUES ('00000000-0000-4000-8000-0000000000aa', 'trust-lab', 'Trust Lab', true) ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "sites" FORCE ROW LEVEL SECURITY;
