"use client";

import { useTranslations } from "next-intl";
import { IconMapPin, IconPhoneCall } from "@tabler/icons-react";
import CarrierBadge from "./CarrierBadge";
import ListingLocationMap from "./ListingLocationMap";
import { trackEvent } from "@/lib/insights/queue";
import { maskPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";

export default function ContactUser({
  validPhones,
  phoneRevealed,
  onRevealPhone,
  district,
  province,
  coords,
  locationLine,
  addressLine,
  listingId,
  contactDisabled = false,
}: {
  validPhones: string[];
  phoneRevealed: boolean;
  onRevealPhone: () => void;
  district?: { name?: string };
  province?: { name?: string };
  coords?: { lat: number; lng: number } | null;
  locationLine?: string;
  addressLine?: string;
  listingId?: string;
  contactDisabled?: boolean;
}) {
  const t = useTranslations("Post");
  const phones = validPhones.map((value, index) => ({
    value,
    color: index % 2 === 0 ? "text-[#f68b1e]" : "text-[#118c28]",
    badgeBg: index % 2 === 0 ? "bg-[#f68b1e]" : "bg-[#118c28]",
    letter: index % 2 === 0 ? "C" : "S",
  }));

  const heading =
    locationLine ?? [district?.name, province?.name].filter(Boolean).join(", ");
  const mapQuery = [heading, addressLine].filter(Boolean).join(", ");

  const phoneNodes = (linked: boolean) => (
    <>
      {phones.map((phone) => (
        <span key={phone.value} className={`flex items-center ${phone.color}`}>
          <CarrierBadge
            phone={phone.value}
            className="mr-1"
            fallback={
              <span
                className={cn(
                  phone.badgeBg,
                  "text-white type-discount w-[15px] h-[15px] flex items-center justify-center rounded-sm mr-2",
                )}
              >
                {phone.letter}
              </span>
            }
          />
          {linked ? (
            <a
              href={`tel:${phone.value}`}
              onClick={() => {
                if (listingId) trackEvent(listingId, "call");
              }}
              className="hover:underline"
            >
              {phone.value}
            </a>
          ) : (
            maskPhone(phone.value)
          )}
        </span>
      ))}
    </>
  );

  return (
    <>
      <div className="mt-4">
        <p className="type-body-sm text-foreground mb-3">{t("contactHint")}</p>
        <div className="flex items-start gap-2">
          <IconPhoneCall className="shrink-0 scale-80 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <h3 className="type-card-heading mb-2">{t("contactPhones")}</h3>
            {validPhones.length === 0 ? null : phoneRevealed ? (
              <div className="flex flex-wrap items-center gap-5 type-nav">
                {phoneNodes(true)}
              </div>
            ) : contactDisabled ? (
              <span className="flex flex-wrap items-center gap-5 type-nav">
                {phoneNodes(false)}
              </span>
            ) : (
              <button
                type="button"
                onClick={onRevealPhone}
                className="-m-2 inline-block max-w-full cursor-pointer rounded-md p-2 text-left transition-colors hover:bg-muted"
              >
                <span className="flex flex-wrap items-center gap-5 type-nav">
                  {phoneNodes(false)}
                </span>
                <span className="mt-2 block text-[#00a0e9] type-meta italic">
                  {t("showPhone")}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="mt-4">
        <div className="flex items-start gap-2">
          <IconMapPin className="shrink-0 scale-80 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <h3 className="type-card-heading mb-2">{heading}</h3>
            {addressLine ? (
              <p className="type-body-sm text-muted-foreground mb-2">
                {addressLine}
              </p>
            ) : null}
          </div>
        </div>
        <ListingLocationMap coords={coords ?? null} locationLine={mapQuery} />
      </div>
    </>
  );
}
