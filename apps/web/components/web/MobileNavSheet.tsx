"use client";

import { Suspense, useState } from "react";
import { Menu, Search } from "lucide-react";
import { FaCamera } from "react-icons/fa";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/ui/theme-switcher";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
import { Link } from "@/i18n/routing";
import LocalSelector from "../LocalSelector";
import SearchBar from "./SearchBar";
import { SocialBar } from "./SocialBar";
import { NotificationBell } from "./NotificationBell";
import type { User } from "./NavBar";

/**
 * The compact-nav (<lg) trigger: a single icon button that opens a right-side
 * sheet holding everything the desktop row shows inline (search, locale,
 * theme, and account/auth links) — see mobile-fix-plan.md §3 W1.
 */
export function MobileNavSheet({ user }: { user: User | null }) {
  const locale = useLocale();
  const tNav = useTranslations("Nav");
  const tSearch = useTranslations("Search");
  const [open, setOpen] = useState(false);
  const isLoggedIn = !!user;

  return (
    <div className="flex items-center gap-1">
      {/* The search field lives in the sheet; /search itself has no input. */}
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        className="h-11 w-11"
        aria-label={tSearch("search")}
        onClick={() => setOpen(true)}
      >
        <Search className="scale-110" />
      </Button>
      <Button
        asChild
        variant="ghost"
        className="h-9 gap-1.5 rounded bg-cta px-3 text-white hover:bg-cta/80 hover:text-white"
      >
        <Link href={isLoggedIn ? "/post" : "/login"}>
          <FaCamera />
          <span className="sr-only sm:not-sr-only">{tNav("sell")}</span>
        </Link>
      </Button>
      {isLoggedIn ? <NotificationBell variant="drawer" /> : null}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="icon-lg"
            className="h-11 w-11"
            aria-label="Open menu"
          >
            <Menu className="scale-125" />
          </Button>
        </SheetTrigger>
        <SheetContent side="right" className="gap-4 overflow-y-auto p-4">
          <SheetHeader className="sr-only">
            <SheetTitle>Menu</SheetTitle>
            <SheetDescription>
              Search, language, theme, and account links.
            </SheetDescription>
          </SheetHeader>
          <Suspense fallback={<div className="h-[42px]" />}>
            <SearchBar onSubmitted={() => setOpen(false)} />
          </Suspense>
          <div className="flex items-center gap-1">
            <LocalSelector defaultValue={locale} label="Language" />
            <ThemeSwitcher />
          </div>
          <Separator />
          {isLoggedIn ? (
            <SocialBar user={user!} hideNotificationBell />
          ) : (
            <div className="flex flex-col items-stretch gap-2">
              <Button
                asChild
                variant="ghost"
                className="h-[42px] px-4 rounded text-base font-medium rounded text-brand bg-transparent border border-transparent transition-all duration-200 hover:bg-brand/80 hover:text-white"
              >
                <Link href="/login">Login</Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                className="h-[42px] px-4 rounded text-base font-medium text-brand bg-transparent border border-transparent transition-all duration-200 hover:bg-brand/80 hover:text-white"
              >
                <Link href="/register">Register</Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                className="h-[42px] bg-cta text-white px-6 text-base font-medium rounded transition-colors hover:bg-cta/80 hover:text-white"
              >
                <Link href={`/login`}>
                  <FaCamera className="scale-120" strokeWidth={2.5} />
                  Sell
                </Link>
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
