import {
  jsonb,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { models } from './brands.schema';

/** The five product families that own a spec page (2026-10-30). */
export const PRODUCT_SPEC_FAMILIES = [
  'car',
  'motorcycle',
  'phone',
  'tablet',
  'smartwatch',
] as const;

export type ProductSpecFamily = (typeof PRODUCT_SPEC_FAMILIES)[number];

export const productSpecFamilyEnum = pgEnum(
  'product_spec_family',
  PRODUCT_SPEC_FAMILIES,
);

/**
 * One label/value row inside a spec group ("Size" → "6.1\"").
 */
export interface ProductSpecItem {
  label: string;
  value: string;
}

/**
 * A GSMArena-style spec section ("Display", "Camera", …). Array order is the
 * display order — Postgres preserves JSONB array order, so no sort columns.
 */
export interface ProductSpecGroup {
  title: string;
  rows: ProductSpecItem[];
}

/**
 * The trusted product-spec page. Identity is the existing `models` row (brand +
 * model name/slug/image); this table only adds the admin-entered spec data, so
 * a listing, the brand/model pickers and the spec page can never disagree
 * about what "iPhone 16" is. One spec page per model (`model_id` unique).
 */
export const productSpecs = pgTable(
  'product_specs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    modelId: uuid('model_id')
      .notNull()
      .references(() => models.id, { onDelete: 'cascade' }),
    // Which family template the page was built from; pinned at create.
    family: productSpecFamilyEnum('family').notNull(),
    // Staff-uploaded product image (Storage public URL). Null falls back to
    // the model's own image.
    image: varchar('image', { length: 500 }),
    specGroups: jsonb('spec_groups')
      .$type<ProductSpecGroup[]>()
      .default([])
      .notNull(),
    // The `enginetypes` attribute option shown as the powertrain tag on the
    // model page (Petrol / Electric / Hybrid / …). Null on non-vehicle
    // families and on pages saved before the field existed; the public header
    // then falls back to a `Fuel Type` spec row when one is present.
    engineType: varchar('engine_type', { length: 60 }),
    // Staff-provided source URL, rendered as a clickable link at the bottom of
    // the phone spec page. Null until an admin adds one.
    referenceUrl: varchar('reference_url', { length: 1000 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex('product_specs_model_id_uq').on(t.modelId)],
);

export type ProductSpecRow = typeof productSpecs.$inferSelect;
export type NewProductSpec = typeof productSpecs.$inferInsert;
