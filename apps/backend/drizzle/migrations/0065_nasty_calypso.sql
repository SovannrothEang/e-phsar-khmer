-- Listing-photo watermark pipeline.
--
-- Existing photos are explicitly grandfathered as `legacy`: they keep their
-- unwatermarked public `url`/`path` and are never reprocessed. The column is
-- added with DEFAULT 'legacy' so every existing row gets it in one pass, then
-- the default is flipped to 'processing' for all new rows a client inserts.
CREATE TYPE "public"."listing_photo_status" AS ENUM('processing', 'ready', 'failed', 'legacy');--> statement-breakpoint
ALTER TABLE "listing_photos" ALTER COLUMN "url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "listing_photos" ALTER COLUMN "path" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "original_path" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "card_path" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "card_url" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "mobile_path" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "mobile_url" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "width" integer;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "height" integer;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "bytes" integer;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "format" varchar(16);--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "watermark_version" integer;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD COLUMN "status" "listing_photo_status" DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "listing_photos" ALTER COLUMN "status" SET DEFAULT 'processing';