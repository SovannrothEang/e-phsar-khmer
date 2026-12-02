import { BadgeCheck } from "lucide-react";
import { ProductSpecGallery } from "@/components/product/ProductSpecGallery";
import type { ProductDetail } from "@/types/product";

const FAMILY_LABELS: Record<string, string> = {
  car: "Cars",
  motorcycle: "Motorcycles",
  phone: "Phones",
  tablet: "Tablets",
  smartwatch: "Smart Watches",
};

/** Best-effort powertrain chip from the spec sheet's own Fuel Type row. */
function fuelTypeOf(
  groups: { rows: { label: string; value: string }[] }[],
): string | null {
  for (const group of groups) {
    for (const row of group.rows) {
      if (/^fuel(?:\s+type)?$/i.test(row.label.trim())) return row.value;
    }
  }
  return null;
}

/**
 * The trusted product card: gallery, then the brand with the `Trusted specs`
 * badge, then a title row with the model name on the left and the family /
 * engine chips on the right, then the staff note. Used as the sticky right
 * column on the product page and as the inline identity block on a listing
 * detail. Label strings come from the caller so this file stays free of i18n
 * hooks (the same convention as `ProductCard`).
 */
export function ProductSpecHeader({
  product,
  trustedBadge,
  trustedNote,
  id,
  headingLevel: Heading = "h1",
}: {
  product: ProductDetail;
  trustedBadge: string;
  trustedNote: string;
  /** Anchor id, used by the listing detail's `View full specs` chip. */
  id?: string;
  /** The ad page already has an h1 (the ad title), so it passes "h2". */
  headingLevel?: "h1" | "h2";
}) {
  // Admin-selected engine type wins; older pages without one fall back to a
  // `Fuel Type` row in the spec sheet.
  const engineType = product.engineType ?? fuelTypeOf(product.specGroups);
  // Uploaded gallery first; otherwise the model image is the single fallback.
  const uploaded = product.images ?? [];
  const images =
    uploaded.length > 0 ? uploaded : product.image ? [product.image] : [];

  return (
    <section
      id={id}
      className="scroll-mt-20 overflow-hidden rounded-sm border border-border bg-card"
    >
      <div className="p-5">
        <ProductSpecGallery
          key={product.modelId}
          images={images}
          alt={`${product.brandName} ${product.modelName}`}
          fallbackInitial={product.brandName.charAt(0).toUpperCase()}
          fit={uploaded.length > 0 ? "cover" : "contain"}
        />

        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-sm font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {product.brandName}
          </p>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#00a0e9]/30 bg-[#00a0e9]/10 px-2.5 py-1 type-meta text-[#00a0e9]">
            <BadgeCheck className="size-3.5" />
            {trustedBadge}
          </span>
        </div>

        <div className="mt-3 flex items-start justify-between gap-3">
          <Heading className="min-w-0 text-xl font-bold leading-tight text-foreground">
            {product.modelName}
          </Heading>
          <div className="flex flex-wrap justify-end gap-1.5">
            <span className="inline-flex items-center rounded-full border border-border bg-muted/50 px-3 py-1 type-meta text-foreground">
              {FAMILY_LABELS[product.family] ?? product.family}
            </span>
            {engineType ? (
              <span className="inline-flex items-center rounded-full border border-border bg-muted/50 px-3 py-1 type-meta text-foreground">
                {engineType}
              </span>
            ) : null}
          </div>
        </div>

        <p className="type-body-sm mt-2 text-muted-foreground">{trustedNote}</p>
      </div>
    </section>
  );
}
