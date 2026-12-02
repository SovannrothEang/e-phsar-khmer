ALTER TABLE "product_specs" ADD COLUMN "images" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product_specs" ADD CONSTRAINT "product_specs_images_max" CHECK (jsonb_array_length("product_specs"."images") <= 5);--> statement-breakpoint
UPDATE "product_specs"
SET "images" = jsonb_build_array("image")
WHERE "image" IS NOT NULL AND btrim("image") <> '';