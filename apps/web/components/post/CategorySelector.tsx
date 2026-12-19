"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import DbImage from "@/components/common/DbImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePostCategories } from "@/hooks/use-post-categories";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Category, Subcategory } from "@/types/post-form";
import { cn } from "@/lib/utils";

function EmptyPane({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center text-muted-foreground">
      {icon}
      <p className="type-body mt-3 text-foreground">{title}</p>
      {description ? (
        <p className="type-meta mt-1 max-w-sm">{description}</p>
      ) : null}
    </div>
  );
}

export function CategorySelector({
  onSelect,
  variant = "page",
}: {
  onSelect: (cat: Category, sub: Subcategory) => void;
  variant?: "page" | "dialog";
}) {
  const t = useTranslations("PostAd");
  const tChat = useTranslations("Chat.thread");
  const tSearch = useTranslations("Search");
  const locale = useLocale();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const { data: categories, isPending, isError, refetch } = usePostCategories(
    locale,
  );

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const allCategories = useMemo(() => categories ?? [], [categories]);
  const showSearch = allCategories.length > 8;

  const filtered = useMemo(() => {
    const q = query.normalize("NFC").toLowerCase().trim();
    if (!q) return allCategories;
    return allCategories.filter((cat) =>
      cat.name.normalize("NFC").toLowerCase().includes(q),
    );
  }, [allCategories, query]);

  const selectedCategory =
    selectedSlug != null
      ? allCategories.find((c) => c.slug === selectedSlug) ?? null
      : null;

  const handleCategoryActivate = (cat: Category) => {
    if (cat.subcategories.length === 0) return;
    setSelectedSlug(cat.slug);
  };

  const handleCategoryKeyDown = (
    e: React.KeyboardEvent,
    cat: Category,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleCategoryActivate(cat);
    }
  };

  const handlePointerEnter = (
    e: React.PointerEvent,
    cat: Category,
  ) => {
    if (
      cat.subcategories.length > 0 &&
      e.pointerType === "mouse" &&
      isDesktop
    ) {
      setSelectedSlug(cat.slug);
    }
  };

  const handleBack = () => {
    setSelectedSlug(null);
    setQuery("");
  };

  const scrollSubPane =
    selectedCategory && selectedCategory.subcategories.length > 15;

  const categoryRow = (cat: Category) => {
    const hasSubs = cat.subcategories.length > 0;
    const selected = selectedSlug === cat.slug;
    return (
      <li key={cat.slug}>
        <button
          type="button"
          disabled={!hasSubs}
          onClick={() => handleCategoryActivate(cat)}
          onKeyDown={(e) => handleCategoryKeyDown(e, cat)}
          onPointerEnter={(e) => handlePointerEnter(e, cat)}
          className={cn(
            "min-h-11 w-full px-3 py-2 flex items-center gap-3 text-left border-l-2 transition-colors",
            selected
              ? "bg-brand/10 border-l-brand text-brand"
              : "border-l-transparent text-foreground hover:bg-muted",
            !hasSubs && "cursor-default opacity-80",
          )}
        >
          <div className="size-8 shrink-0 relative">
            <DbImage
              src={cat.cateIcon}
              alt={cat.name}
              width={32}
              height={32}
              className="object-contain"
              fallback={
                <span className="flex size-8 items-center justify-center rounded-sm bg-muted type-button-sm text-muted-foreground">
                  {cat.name.charAt(0)}
                </span>
              }
            />
          </div>
          <span className="type-body flex-1 min-w-0">{cat.name}</span>
          {hasSubs ? (
            <ChevronRight
              className={cn(
                "size-4 shrink-0",
                selected ? "text-brand" : "text-muted-foreground",
              )}
              aria-hidden
            />
          ) : (
            <span className="type-meta text-muted-foreground shrink-0">
              {t("noOptionsYet")}
            </span>
          )}
        </button>
      </li>
    );
  };

  const searchField = showSearch ? (
    <div className="relative shrink-0 px-3 pb-2 pt-1 md:px-0">
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("searchCategories")}
        className="min-h-11 type-body pr-9"
      />
      {query ? (
        <button
          type="button"
          onClick={() => setQuery("")}
          className="absolute right-5 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground md:right-2"
          aria-label={tSearch("clearSearch")}
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  ) : null;

  const skeletonRows = (
    <ul className="space-y-0">
      {Array.from({ length: 8 }).map((_, i) => (
        <li
          key={i}
          className="min-h-11 px-3 py-2 flex items-center gap-3"
        >
          <Skeleton className="size-8 rounded-sm shrink-0" />
          <Skeleton className="h-4 w-36" />
        </li>
      ))}
    </ul>
  );

  if (isPending) {
    return (
      <div
        className={cn(
          "flex flex-col md:flex-row md:gap-0",
          variant === "dialog" && "min-h-0 flex-1",
        )}
      >
        <div className="md:w-72 md:shrink-0">{skeletonRows}</div>
        <div className="hidden md:block w-px bg-border shrink-0" />
        <div className="hidden md:flex flex-1 min-w-0">{skeletonRows}</div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <AlertCircle className="size-8 text-muted-foreground" />
        <p className="type-body mt-3 text-foreground">{t("loadError")}</p>
        <Button
          type="button"
          variant="outline"
          className="mt-4"
          onClick={() => void refetch()}
        >
          {t("tryAgain")}
        </Button>
      </div>
    );
  }

  const mobileScreenA = selectedSlug === null;
  const subcategoryList = (
    <ul>
      {(selectedCategory?.subcategories ?? []).map((sub) => (
        <li key={sub.slug}>
          <button
            type="button"
            onClick={() =>
              selectedCategory && onSelect(selectedCategory, sub)
            }
            className="min-h-11 w-full px-3 py-2 flex items-center gap-3 text-left hover:bg-muted type-body text-foreground"
          >
            <div className="size-8 shrink-0 relative">
              <DbImage
                src={sub.subcate}
                alt={sub.name}
                width={32}
                height={32}
                className="object-contain"
                fallback={
                  <span className="flex size-8 items-center justify-center rounded-sm bg-muted type-button-sm text-muted-foreground">
                    {sub.name.charAt(0)}
                  </span>
                }
              />
            </div>
            <span className="flex-1 min-w-0">{sub.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  const desktopRightPane = (
    <div
      className={cn(
        "hidden md:flex flex-1 min-w-0 flex-col",
        variant === "dialog" && "min-h-0",
      )}
    >
      {selectedCategory ? (
        <>
          <p className="type-section-title px-3 py-3 shrink-0">
            {t("chooseSubcategory")}
          </p>
          <div
            className={cn(
              scrollSubPane && "max-h-[620px] overflow-y-auto",
              variant === "dialog" && "min-h-0 flex-1 overflow-y-auto",
            )}
          >
            {subcategoryList}
          </div>
        </>
      ) : (
        <EmptyPane
          icon={<ChevronRight className="size-8 text-muted-foreground/40" />}
          title={t("pickToSeeOptions")}
        />
      )}
    </div>
  );

  const categoryPaneContent =
    query && filtered.length === 0 ? (
      <EmptyPane
        icon={<Search className="size-8 text-muted-foreground" />}
        title={t("noCategoryMatch")}
        description={`\u201c${query}\u201d`}
      />
    ) : (
      <ul>{(query ? filtered : allCategories).map(categoryRow)}</ul>
    );

  return (
    <div
      className={cn(
        "flex flex-col md:flex-row",
        variant === "dialog" && "min-h-0 flex-1 overflow-hidden",
      )}
    >
      {/* Mobile Screen B header */}
      {!mobileScreenA && (
        <div className="md:hidden flex items-center gap-2 shrink-0 border-b border-border px-2 py-1">
          <button
            type="button"
            onClick={handleBack}
            className="min-h-11 -ml-2 flex items-center gap-1 px-2 type-nav text-foreground"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {tChat("back")}
          </button>
          <p className="type-section-title truncate flex-1 min-w-0">
            {selectedCategory?.name}
          </p>
        </div>
      )}

      {/* Category pane — Screen A on mobile */}
      <div
        className={cn(
          "flex flex-col min-w-0 md:w-72 md:shrink-0",
          !mobileScreenA && "hidden md:flex",
          variant === "dialog" && "min-h-0",
        )}
      >
        {mobileScreenA && (
          <p className="type-section-title px-3 py-3 shrink-0 md:px-3">
            {t("chooseCategory")}
          </p>
        )}
        {searchField}
        <div
          className={cn(
            variant === "dialog" && mobileScreenA && "min-h-0 flex-1 overflow-y-auto",
          )}
        >
          {categoryPaneContent}
        </div>
      </div>

      <div className="hidden md:block w-px bg-border shrink-0 self-stretch" />

      {/* Mobile Screen B — subcategories */}
      <div
        className={cn(
          "md:hidden flex flex-1 flex-col min-w-0",
          mobileScreenA && "hidden",
          variant === "dialog" && "min-h-0 flex-1 overflow-y-auto",
        )}
      >
        {subcategoryList}
      </div>

      {desktopRightPane}
    </div>
  );
}