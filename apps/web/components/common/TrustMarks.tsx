"use client";

import { CircleCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export function PremiumTag({
  surface = "card",
}: {
  surface?: "card" | "brand" | "overlay";
}) {
  const t = useTranslations("Common");
  const surfaceClass =
    surface === "brand"
      ? "bg-white/20 text-white"
      : surface === "overlay"
        ? "bg-card/95 text-foreground shadow-sm ring-1 ring-border backdrop-blur-xs"
        : "bg-muted text-foreground border border-border";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-sm px-1.5 py-0.5 type-button-sm",
        surfaceClass,
      )}
      aria-label={t("paidPlanAria")}
    >
      {t("premiumAccount")}
    </span>
  );
}

export function ConfirmedMark({
  kind,
}: {
  kind: "phone" | "email" | "contact";
}) {
  const t = useTranslations("Common");
  const label =
    kind === "phone"
      ? t("phoneConfirmed")
      : kind === "email"
        ? t("emailConfirmed")
        : t("contactConfirmed");

  return (
    <span className="inline-flex shrink-0 items-center gap-1 type-meta text-brand">
      <CircleCheck className="size-3.5 shrink-0" aria-hidden />
      {label}
    </span>
  );
}
