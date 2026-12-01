-- Draft/publish state was removed: every saved spec page is public now.
DROP INDEX IF EXISTS "product_specs_is_published_idx";--> statement-breakpoint
ALTER TABLE "product_specs" DROP COLUMN IF EXISTS "is_published";