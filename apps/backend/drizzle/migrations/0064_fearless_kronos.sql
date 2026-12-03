-- 0054 built the expiry index with a plain CREATE INDEX, which takes a SHARE
-- lock on `listings` and blocks every insert and update for the whole build.
-- This migration replaces it without ever blocking writes, and widens the key
-- to cover the expiry sweep's keyset ORDER BY (expires_at, id):
--
--   expand   build (status, expires_at, id) with CREATE INDEX CONCURRENTLY
--   backfill the concurrent build itself indexes every existing row
--   verify   refuse to continue while the new index is invalid
--   contract drop the old (status, expires_at) index concurrently
--
-- A failed concurrent build leaves an INVALID index behind; the verify step
-- keeps the old index in place in that case, so the table is never left
-- without an expiry index. Recovery is `DROP INDEX CONCURRENTLY IF EXISTS
-- "listings_status_expires_at_id_idx"` and re-running the migration.
--
-- drizzle-kit applies a migration inside one transaction, and CREATE INDEX
-- CONCURRENTLY cannot run in a transaction block. The leading COMMIT ends
-- that transaction for this file; the trailing BEGIN reopens one so the
-- migration journal row (and any later migration in the same run) still
-- commits as a unit. Applied by hand with psql the same statements are
-- equally valid — COMMIT outside a transaction is only a warning.
COMMIT;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "listings_status_expires_at_id_idx" ON "listings" USING btree ("status","expires_at","id") WHERE "listings"."expires_at" is not null;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'listings_status_expires_at_id_idx'
      AND i.indisvalid
  ) THEN
    RAISE EXCEPTION 'listings_status_expires_at_id_idx is missing or invalid; drop it and re-apply this migration';
  END IF;
END $$;--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "listings_status_expires_at_idx";--> statement-breakpoint
BEGIN;
