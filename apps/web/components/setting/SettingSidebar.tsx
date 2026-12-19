"use client";

import { Link } from "@/i18n/routing";
import { ChevronRight } from "lucide-react";
import { AccountIdentity } from "./AccountIdentity";
import { SettingsNav } from "./SettingsNav";
import type { SettingsUser } from "@/lib/auth/current-user";

/**
 * The settings rail every sub-page opens with. Hidden below `md`: a phone has
 * no room for a rail beside the page, and the settings layout's back link
 * returns to the /settings hub instead. `me` is optional because the
 * billing-address components (client-side) render the same rail without a
 * profile — they get blank values rather than a fabricated name.
 */
export default function SettingSidebar({ me }: { me?: SettingsUser | null }) {
  return (
    <div className="hidden min-h-screen w-full max-w-md shrink-0 bg-muted pb-10 md:block">
      <Link
        href={{ pathname: "/settings/edit-profile" }}
        className="flex items-center justify-between rounded-sm border border-transparent bg-card p-2 hover:border-border hover:bg-background/50"
      >
        <AccountIdentity me={me} />
        <ChevronRight size={24} className="text-gray-300" />
      </Link>
      <SettingsNav me={me} />
    </div>
  );
}
