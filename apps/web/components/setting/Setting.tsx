"use client";

import { Link } from "@/i18n/routing";
import { ChevronRight } from "lucide-react";
import { AccountIdentity } from "./AccountIdentity";
import { SettingsNav } from "./SettingsNav";
import type { SettingsUser } from "@/lib/auth/current-user";

/** The settings hub: a full-width list of account rows. */
export default function Settings({ me }: { me?: SettingsUser | null }) {
  return (
    <div className="min-h-screen bg-muted pb-30 pt-2">
      <div className="mx-auto max-w-6xl px-4">
        <main className="mx-auto max-w-4xl px-4">
          <h1 className="type-page-title mb-4 mt-2 text-foreground">
            Settings
          </h1>
          <Link
            href={{ pathname: "/settings/edit-profile" }}
            className="flex items-center justify-between rounded-sm border border-transparent bg-card p-2 hover:border-border hover:bg-background/50"
          >
            <AccountIdentity me={me} />
            <ChevronRight size={24} className="text-gray-300" />
          </Link>
          <SettingsNav me={me} />
        </main>
      </div>
    </div>
  );
}
