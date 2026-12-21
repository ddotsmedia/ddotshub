CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ddh_join_text(text[]) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT coalesce(array_to_string($1, ' '), '') $$;
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "search_tsv" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple'::regconfig, coalesce("name", '')), 'A') ||
  setweight(to_tsvector('simple'::regconfig, ddh_join_text("aliases")), 'A') ||
  setweight(to_tsvector('simple'::regconfig, coalesce("publisher", '')), 'B') ||
  setweight(to_tsvector('simple'::regconfig, coalesce("summary", '')), 'C')
) STORED;
--> statement-breakpoint
CREATE INDEX "applications_search_tsv_idx" ON "applications" USING gin ("search_tsv");
--> statement-breakpoint
CREATE INDEX "applications_name_trgm_idx" ON "applications" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "applications_publisher_trgm_idx" ON "applications" USING gin ("publisher" gin_trgm_ops);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ddh_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is immutable (% rejected)', TG_TABLE_NAME, TG_OP; END $$;
--> statement-breakpoint
CREATE TRIGGER releases_immutable BEFORE UPDATE OR DELETE ON "releases" FOR EACH ROW EXECUTE FUNCTION ddh_reject_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION ddh_reject_mutation();
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ddotshub_app') THEN CREATE ROLE ddotshub_app NOLOGIN; END IF;
END $$;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ddotshub_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "releases", "audit_log" FROM ddotshub_app;
