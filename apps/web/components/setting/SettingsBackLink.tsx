"use client";

import { ChevronLeft } from "lucide-react";
import { Link, usePathname } from "@/i18n/routing";

/** Phone-only way back to the hub, since the sub-page rail is hidden there. */
export function SettingsBackLink() {
  const pathname = usePathname();
  if (pathname === "/settings") return null;
  return (
    <Link
      href={{ pathname: "/settings" }}
      className="flex items-center gap-1 bg-muted px-4 pt-4 type-body-sm text-muted-foreground md:hidden"
    >
      <ChevronLeft size={18} />
      Settings
    </Link>
  );
}
