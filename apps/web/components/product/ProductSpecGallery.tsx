"use client";

import { useState } from "react";
import DbImage from "@/components/common/DbImage";
import { cn } from "@/lib/utils";

/**
 * The spec page gallery: one full-bleed 3:2 hero plus a row of equal
 * thumbnails that spans the hero width.
 *
 * 1 image → hero only. 2–5 images → the hero follows the selected thumbnail,
 * the rail shows every image, and the first image is the default cover. The
 * header content never reflows by image count — the gallery owns the whole
 * variation.
 */
export function ProductSpecGallery({
  images,
  alt,
  fallbackInitial,
  fit = "cover",
}: {
  images: string[];
  alt: string;
  fallbackInitial: string;
  /** The model-image fallback is a cutout; uploaded photos should fill. */
  fit?: "cover" | "contain";
}) {
  const [selected, setSelected] = useState(0);
  const activeIndex = selected < images.length ? selected : 0;
  const active = images[activeIndex] ?? null;

  return (
    <div className="space-y-2">
      <div
        className={cn(
          "relative flex w-full items-center justify-center overflow-hidden rounded-sm bg-muted",
          active ? "aspect-[3/2]" : "h-24",
        )}
      >
        {active ? (
          <DbImage
            src={active}
            alt={alt}
            fill
            sizes="(max-width: 1024px) 100vw, 896px"
            preload
            className={fit === "cover" ? "object-cover" : "object-contain"}
            fallback={
              <span className="type-page-title text-muted-foreground">
                {fallbackInitial}
              </span>
            }
          />
        ) : (
          <span className="type-card-heading text-muted-foreground">
            {fallbackInitial}
          </span>
        )}
      </div>

      {images.length > 1 ? (
        <div
          className="grid gap-2"
          style={{
            gridTemplateColumns: `repeat(${images.length}, minmax(0, 1fr))`,
          }}
        >
          {images.map((image, index) => (
            <button
              key={`${image}-${index}`}
              type="button"
              onClick={() => setSelected(index)}
              aria-label={`Show image ${index + 1}`}
              aria-pressed={index === activeIndex}
              className={cn(
                "relative aspect-square min-w-0 overflow-hidden rounded-sm border-2 bg-muted transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00a0e9] focus-visible:ring-offset-2",
                index === activeIndex
                  ? "border-[#00a0e9]"
                  : "border-transparent hover:border-border",
              )}
            >
              <DbImage
                src={image}
                alt=""
                fill
                sizes="(max-width: 1024px) 18vw, 172px"
                loading="lazy"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
