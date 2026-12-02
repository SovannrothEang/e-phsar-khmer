"use client";

import { useActiveSection } from "@/hooks/use-active-section";
import { cn } from "@/lib/utils";

export interface ProductSpecNavItem {
  id: string;
  title: string;
}

/**
 * Sticky product spec navigation. The active link follows scroll position and
 * switches immediately on click.
 */
export function ProductSpecNav({
  items,
  updatedAt,
  sourceUrl,
  labels,
}: {
  items: ProductSpecNavItem[];
  updatedAt: string;
  sourceUrl: string | null;
  labels: { onThisPage: string; updated: string; viewSource: string };
}) {
  const [activeId, setActiveId] = useActiveSection(
    items.map((item) => item.id),
  );

  return (
    <div className="rounded-sm border border-border bg-card p-4">
      <h2 className="type-card-heading text-foreground">{labels.onThisPage}</h2>
      <nav className="mt-3">
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={() => setActiveId(item.id)}
                aria-current={activeId === item.id ? "location" : undefined}
                className={cn(
                  "block border-l-2 px-2 py-1 type-body-sm transition-colors",
                  activeId === item.id
                    ? "border-[#00a0e9] bg-[#00a0e9]/10 font-medium text-[#00a0e9]"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {item.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-4 border-t border-border pt-3">
        <p className="type-body-sm text-muted-foreground">
          {labels.updated} {updatedAt}
        </p>
        {sourceUrl ? (
          <a
            href={sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-block type-body-sm text-[#00a0e9] hover:underline"
          >
            {labels.viewSource}
          </a>
        ) : null}
      </div>
    </div>
  );
}
