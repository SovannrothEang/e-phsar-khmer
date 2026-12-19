"use client";

import { Suspense, use, useState } from "react";
import { useTranslations } from "next-intl";
import { IconBookmark, IconPhoneCall } from "@tabler/icons-react";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { ContactSellerButton } from "@/components/chat/contact-seller-button";
import { useReactions } from "@/components/reactions/reactions-provider";
import { ApplyJobButton, ApplyJobButtonPlaceholder } from "./ApplyJobButton";
import type { JobApplyState } from "./Post-Detail";
import CarrierBadge from "./CarrierBadge";
import type { ListingContext } from "@/types/chat";
import { maskPhone } from "@/lib/phone";
import { trackEvent } from "@/lib/insights/queue";
import { cn } from "@/lib/utils";

const isPromise = <T,>(value: T | Promise<T>): value is Promise<T> =>
  typeof (value as { then?: unknown } | null)?.then === "function";

function BarShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-mobile-action-bar
      className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-border bg-card px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden"
    >
      {children}
    </div>
  );
}

function SaveButton({ listingId }: { listingId: string }) {
  const t = useTranslations("Common");
  const reactions = useReactions();
  const saved = reactions.isSaved(listingId);

  return (
    <button
      type="button"
      aria-label={saved ? t("unsave") : t("save")}
      aria-pressed={saved}
      disabled={reactions.isPending(listingId)}
      onClick={() => reactions.toggleSave(listingId)}
      className="size-11 shrink-0 rounded-sm border border-border bg-card hover:bg-muted flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
    >
      <IconBookmark
        size={20}
        className={saved ? "fill-brand text-brand" : "text-foreground"}
      />
    </button>
  );
}

function phoneFallback(index: number) {
  if (index < 2) {
    return (
      <span
        className={cn(
          "flex size-4 items-center justify-center rounded-sm text-white type-discount",
          index === 0 ? "bg-orange-400" : "bg-green-600",
        )}
      >
        {index === 0 ? "C" : "S"}
      </span>
    );
  }
  return (
    <span className="flex size-4 items-center justify-center rounded-sm bg-muted text-muted-foreground type-discount">
      #
    </span>
  );
}

function JobApplyResolved({
  jobApply,
  listingId,
  listingTitle,
  viewerId,
  posterId,
  applyClassName,
}: {
  jobApply: Promise<JobApplyState | null>;
  listingId: string;
  listingTitle: string;
  viewerId: string | null;
  posterId: string;
  applyClassName: string;
}) {
  const state = use(jobApply);
  if (!state) return null;
  return (
    <BarShell>
      <ApplyJobButton
        listingId={listingId}
        listingTitle={listingTitle}
        viewerId={viewerId}
        posterId={posterId}
        resume={state.resume}
        appliedApplicationId={state.appliedApplicationId}
        className={applyClassName}
      />
      <SaveButton listingId={listingId} />
    </BarShell>
  );
}

export function MobileContactBar({
  isOwnAd,
  isExpired,
  isJobListing,
  jobApply,
  validPhones,
  phoneRevealed,
  onRevealPhone,
  listingId,
  listingTitle,
  listing,
  sellerId,
  viewerId,
  posterId,
}: {
  isOwnAd: boolean;
  isExpired: boolean;
  isJobListing: boolean;
  jobApply?: JobApplyState | null | Promise<JobApplyState | null>;
  validPhones: string[];
  phoneRevealed: boolean;
  onRevealPhone: () => void;
  listingId: string;
  listingTitle: string;
  listing: ListingContext;
  sellerId: string;
  viewerId?: string | null;
  posterId: string;
}) {
  const t = useTranslations("Post");
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (isOwnAd) return null;

  if (isExpired) {
    return (
      <BarShell>
        <div className="flex min-h-11 flex-1 items-center rounded-sm bg-muted px-3 py-2 type-meta text-muted-foreground">
          {t("expiredContact")}
        </div>
        <SaveButton listingId={listingId} />
      </BarShell>
    );
  }

  if (isJobListing && jobApply == null) return null;

  if (isJobListing && jobApply != null) {
    const applyClassName = "flex-1 h-auto min-h-11";
    if (isPromise(jobApply)) {
      return (
        <Suspense
          fallback={
            <BarShell>
              <ApplyJobButtonPlaceholder className={applyClassName} />
              <SaveButton listingId={listingId} />
            </BarShell>
          }
        >
          <JobApplyResolved
            jobApply={jobApply}
            listingId={listingId}
            listingTitle={listingTitle}
            viewerId={viewerId ?? null}
            posterId={posterId}
            applyClassName={applyClassName}
          />
        </Suspense>
      );
    }
    if (!jobApply) return null;
    return (
      <BarShell>
        <ApplyJobButton
          listingId={listingId}
          listingTitle={listingTitle}
          viewerId={viewerId ?? null}
          posterId={posterId}
          resume={jobApply.resume}
          appliedApplicationId={jobApply.appliedApplicationId}
          className={applyClassName}
        />
        <SaveButton listingId={listingId} />
      </BarShell>
    );
  }

  const callClasses =
    "flex-1 min-h-11 rounded-sm border border-border bg-card text-foreground hover:bg-muted type-nav flex items-center justify-center gap-2";

  return (
    <>
      <BarShell>
        {validPhones.length > 0 &&
          (validPhones.length === 1 && phoneRevealed ? (
            <a
              href={`tel:${validPhones[0]}`}
              onClick={() => trackEvent(listingId, "call")}
              className={callClasses}
            >
              <IconPhoneCall size={18} aria-hidden />
              {t("call")}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className={callClasses}
            >
              <IconPhoneCall size={18} aria-hidden />
              {t("call")}
            </button>
          ))}
        <ContactSellerButton
          sellerId={sellerId}
          listingId={listingId}
          listing={listing}
          viewerId={viewerId}
          className="flex-1 h-auto min-h-11 rounded-sm bg-cta hover:bg-cta/80 text-white"
        />
        <SaveButton listingId={listingId} />
      </BarShell>

      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{t("contactPhones")}</DrawerTitle>
          </DrawerHeader>
          <div className="mx-4 border-l-3 border-l-cta py-1 pl-3 type-body-sm text-foreground">
            {t("contactSheetSafety")}
          </div>
          <ul className="space-y-2 px-4 pt-3">
            {validPhones.map((phone, index) => (
              <li key={phone} className="flex items-center gap-2 type-nav">
                <CarrierBadge phone={phone} fallback={phoneFallback(index)} />
                {phoneRevealed ? phone : maskPhone(phone)}
              </li>
            ))}
          </ul>
          {!phoneRevealed ? (
            <div className="px-4 py-4">
              <button
                type="button"
                onClick={onRevealPhone}
                className="w-full min-h-11 rounded-sm bg-cta hover:bg-cta/80 text-white type-nav"
              >
                {t("showPhone")}
              </button>
            </div>
          ) : (
            <ul className="space-y-2 px-4 pb-6 pt-2">
              {validPhones.map((phone, index) => (
                <li key={`dial-${phone}`}>
                  <a
                    href={`tel:${phone}`}
                    onClick={() => trackEvent(listingId, "call")}
                    className="flex w-full min-h-11 items-center justify-center gap-2 rounded-sm border border-border bg-card hover:bg-muted type-nav"
                  >
                    <CarrierBadge
                      phone={phone}
                      fallback={phoneFallback(index)}
                    />
                    {t("callNumber", { number: phone })}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}
