ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- The application may create and maintain accounts, but can never grant itself platform-admin:
-- it has no UPDATE on is_platform_admin and its inserts do not name that column.
DO $$ BEGIN
  GRANT INSERT (id, email, display_name, password_hash, is_active) ON users TO opshub_app;
  GRANT UPDATE (display_name, password_hash, is_active, token_version, updated_at) ON users TO opshub_app;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
--> statement-breakpoint
-- Platform administrators see every site and membership (hidden system sites excluded).
CREATE OR REPLACE FUNCTION is_platform_admin() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce((SELECT is_platform_admin FROM users WHERE id = app_user_id()), false) $$;
--> statement-breakpoint
DROP POLICY IF EXISTS site_visibility ON sites;
--> statement-breakpoint
CREATE POLICY site_visibility ON sites FOR SELECT
  USING ((is_platform_admin() AND NOT is_system) OR id = app_site_id() OR id IN (SELECT site_id FROM user_site_roles WHERE user_id = app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS membership_read ON user_site_roles;
--> statement-breakpoint
CREATE POLICY membership_read ON user_site_roles FOR SELECT
  USING (is_platform_admin() OR user_id = app_user_id() OR site_id = app_site_id());
--> statement-breakpoint
DO $$ BEGIN
  GRANT EXECUTE ON FUNCTION is_platform_admin() TO opshub_app;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;
