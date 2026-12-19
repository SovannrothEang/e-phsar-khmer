"use client";

import { useState, type ComponentType } from "react";
import {
  IconLayoutDashboard,
  IconUsers,
  IconFileText,
  IconChevronRight,
  IconCreditCard,
  IconFolder,
  IconFolders,
  IconStack2,
  IconSpeakerphone,
  IconCalendarDollar,
  IconMessageChatbot,
  IconPackages,
  IconClockHour4,
  IconGift,
  IconAccessPoint,
  IconCalendarStats,
  IconBriefcase,
  IconCircleLetterB,
  IconCircleLetterM,
  IconCircleLetterT,
  IconCarOffRoad,
  IconAdjustmentsShare,
  IconUserExclamation,
  IconCameraExclamation,
  IconUserCog,
  IconUserDollar,
  IconListDetails,
  IconDeviceMobile,
  IconCar,
  IconMotorbike,
  IconDeviceTablet,
  IconDeviceWatch,
} from "@tabler/icons-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { usePathname } from "next/navigation";
import { FAMILY_PAGES } from "@/lib/product-spec-families";
import { BrandWordmark } from "@/components/web/BrandWordmark";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarFooter,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/** Both staff tiers. `super_admin` is governance-only, so it is NOT a superset. */
export type StaffRole = "admin" | "super_admin";

export type MenuItem = {
  title: string;
  icon: ComponentType<{ className?: string }>;
  href: string;
  /** Tiers that see this entry. Omitted = both. */
  roles?: StaffRole[];
  items?: {
    title: string;
    icon: ComponentType<{ className?: string }>;
    href: string;
  }[];
};
export type DocumentItem = {
  title: string;
  icon: ComponentType<{ className?: string }>;
  href: string;
  items?: {
    title: string;
    icon: ComponentType<{ className?: string }>;
    href: string;
  }[];
};

const SPEC_FAMILY_ICONS = {
  car: IconCar,
  motorcycle: IconMotorbike,
  phone: IconDeviceMobile,
  tablet: IconDeviceTablet,
  smartwatch: IconDeviceWatch,
} as const;

export const menuItems: MenuItem[] = [
  {
    title: "Dashboard",
    icon: IconLayoutDashboard,
    href: "/wanderer/dashboard",
  },
  {
    title: "Categories",
    icon: IconFolder,
    href: "/wanderer/dashboard/categories",
    roles: ["admin"],
  },
  {
    title: "Listings",
    icon: IconListDetails,
    href: "/wanderer/dashboard/listings",
    roles: ["admin"],
  },
  {
    title: "Subcategories",
    icon: IconFolders,
    href: "/wanderer/dashboard/subcategories",
    roles: ["admin"],
  },
  // Group the attributes sub-items nested inside the main Attributes item!
  {
    title: "Attributes",
    icon: IconStack2,
    href: "/wanderer/dashboard/attributes",
    roles: ["admin"],
    items: [
      {
        title: "Brands",
        icon: IconCircleLetterB,
        href: "/wanderer/dashboard/attributes/brands",
      },
      {
        title: "Models",
        icon: IconCircleLetterM,
        href: "/wanderer/dashboard/attributes/models",
      },
      {
        title: "Body Types",
        icon: IconCarOffRoad,
        href: "/wanderer/dashboard/attributes/bodytypes",
      },
      {
        title: "Accessories",
        icon: IconAdjustmentsShare,
        href: "/wanderer/dashboard/attributes/accessories",
      },
      {
        title: "Types",
        icon: IconCircleLetterT,
        href: "/wanderer/dashboard/attributes/types",
      },
      {
        title: "Job Types",
        icon: IconBriefcase,
        href: "/wanderer/dashboard/attributes/jobtypes",
      },
      {
        title: "Networks",
        icon: IconAccessPoint,
        href: "/wanderer/dashboard/attributes/networks",
      },
      {
        title: "Years",
        icon: IconCalendarStats,
        href: "/wanderer/dashboard/attributes/years",
      },
    ],
  },
  {
    title: "Product Specifications",
    icon: IconDeviceMobile,
    href: "/wanderer/dashboard/product-specifications/cars",
    roles: ["admin"],
    items: FAMILY_PAGES.map((page) => ({
      title: page.label,
      icon: SPEC_FAMILY_ICONS[page.family],
      href: `/wanderer/dashboard/product-specifications/${page.slug}`,
    })),
  },
  {
    title: "Team",
    icon: IconUsers,
    href: "/wanderer/dashboard/team",
    roles: ["super_admin"],
  },
  {
    title: "Advertisements",
    icon: IconSpeakerphone,
    href: "/wanderer/dashboard/advertisements",
    roles: ["super_admin"],
  },
  {
    title: "Manage Users",
    icon: IconUserCog,
    href: "/wanderer/dashboard/users",
    roles: ["admin"],
    items: [
      {
        title: "Users",
        icon: IconUsers,
        href: "/wanderer/dashboard/users",
      },
      {
        title: "Subscription Users",
        icon: IconUserDollar,
        href: "/wanderer/dashboard/users-subscription",
      },
    ],
  },
] as const;

const subscriptionSubItems = [
  {
    title: "Subscriptions",
    icon: IconCalendarDollar,
    href: "/wanderer/dashboard/subscription",
  },
  {
    title: "Tiers",
    icon: IconPackages,
    href: "/wanderer/dashboard/subscription/tiers",
  },
  {
    title: "Terms",
    icon: IconClockHour4,
    href: "/wanderer/dashboard/subscription/terms",
  },
  {
    title: "Free Plan",
    icon: IconGift,
    href: "/wanderer/dashboard/subscription/free-plan",
  },
] as const;

const documentItems: DocumentItem[] = [
  {
    title: "Reports",
    icon: IconFileText,
    href: "/wanderer/dashboard/report",
    items: [
      {
        title: "Report Users",
        icon: IconUserExclamation,
        href: "/wanderer/dashboard/report/users",
      },
      {
        title: "Report Posts",
        icon: IconCameraExclamation,
        href: "/wanderer/dashboard/report/posts",
      },
    ],
  }, // Use object style here too
  {
    title: "Feedback",
    icon: IconMessageChatbot,
    href: "/wanderer/dashboard/feedback",
  },
] as const; // <--- Add this

type SubMenuItem = {
  title: string;
  icon: ComponentType<{ className?: string }>;
  href: string;
};

/**
 * The collapsed rail's version of a group: the parent icon opens its children
 * in a dropdown. The label uses the native `title` (not SidebarMenuButton's
 * `tooltip`) because a Radix dropdown trigger cannot be nested inside a Radix
 * tooltip trigger via `asChild` — the tooltip wrapper swallows the trigger.
 */
function CollapsedGroupItem({
  title,
  icon: Icon,
  items,
  pathname,
}: {
  title: string;
  icon: ComponentType<{ className?: string }>;
  items: readonly SubMenuItem[];
  pathname: string;
}) {
  return (
    <SidebarMenuItem>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton
            title={title}
            isActive={items.some((s) => isActiveHref(pathname, s.href, items))}
          >
            <Icon className="size-4" />
            <span>{title}</span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-48">
          <DropdownMenuLabel>{title}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {items.map((subItem) => (
            <DropdownMenuItem key={subItem.title} asChild>
              <Link
                href={subItem.href}
                aria-current={
                  isActiveHref(pathname, subItem.href, items)
                    ? "page"
                    : undefined
                }
                className={cn(
                  "flex cursor-pointer items-center gap-2",
                  isActiveHref(pathname, subItem.href, items) && "font-medium",
                )}
              >
                <subItem.icon className="size-4" />
                <span>{subItem.title}</span>
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

/** A link is active on its own route or any nested route, unless a sibling matches more specifically. */
function isActiveHref(
  pathname: string,
  href: string,
  siblings: readonly { href: string }[] = [],
) {
  const matches = (h: string) =>
    pathname === h ||
    (h !== "/wanderer/dashboard" && pathname.startsWith(`${h}/`));
  return (
    matches(href) &&
    !siblings.some((s) => s.href.length > href.length && matches(s.href))
  );
}

function NavItem({
  item,
  collapsed,
  pathname,
}: {
  item: {
    title: string;
    icon: ComponentType<{ className?: string }>;
    href: string;
    items?: readonly SubMenuItem[];
  };
  collapsed: boolean;
  pathname: string;
}) {
  const { items } = item;
  if (!items) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          tooltip={item.title}
          isActive={isActiveHref(pathname, item.href)}
        >
          <Link href={item.href}>
            <item.icon className="size-4" />
            <span>{item.title}</span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }
  if (collapsed) {
    return (
      <CollapsedGroupItem
        title={item.title}
        icon={item.icon}
        items={items}
        pathname={pathname}
      />
    );
  }
  return <NavGroup item={{ ...item, items }} pathname={pathname} />;
}

/**
 * An expandable group. It is controlled so it follows client-side navigation:
 * when the route changes the open state is re-derived from it (adjusting state
 * during render, no effect), while a manual toggle still sticks until then.
 */
function NavGroup({
  item,
  pathname,
}: {
  item: {
    title: string;
    icon: ComponentType<{ className?: string }>;
    href: string;
    items: readonly SubMenuItem[];
  };
  pathname: string;
}) {
  const { items } = item;
  const groupActive =
    isActiveHref(pathname, item.href) ||
    items.some((s) => isActiveHref(pathname, s.href, items));
  const [state, setState] = useState({ pathname, open: groupActive });
  if (state.pathname !== pathname) {
    setState({ pathname, open: groupActive });
  }
  const open = state.pathname === pathname ? state.open : groupActive;
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => setState({ pathname, open: next })}
      className="group/collapsible"
    >
      {" "}
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={item.title} isActive={groupActive}>
            <item.icon className="size-4" />
            <span>{item.title}</span>
            <IconChevronRight className="ml-auto size-4 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {items.map((subItem) => (
              <SidebarMenuSubItem key={subItem.title}>
                <SidebarMenuSubButton
                  asChild
                  isActive={isActiveHref(pathname, subItem.href, items)}
                >
                  <Link href={subItem.href}>
                    <subItem.icon className="size-4" />
                    <span>{subItem.title}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

const premiumItem = {
  title: "Premium",
  icon: IconCreditCard,
  href: "/wanderer/dashboard/subscription",
  items: subscriptionSubItems,
};

export function AppSidebar({ userRole }: { userRole: string }) {
  const role = userRole as StaffRole;
  const pathname = usePathname();
  const { state, isMobile } = useSidebar();
  // The sidebar primitive hides SidebarMenuSub in the icon rail, so a group's
  // parent has to open its children in a dropdown there instead of an inline
  // collapsible that would render nowhere.
  const collapsed = state === "collapsed" && !isMobile;
  // super_admin is a governance tier, not a bigger admin tier: it sees only
  // the entries that name it, which is why this filters in both directions.
  const visibleMenuItems = menuItems.filter(
    (item) => !item.roles || item.roles.includes(role),
  );
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="p-4 group-data-[collapsible=icon]:p-[7px]">
        <Link
          href="/"
          className="flex w-full items-center justify-start gap-2 overflow-hidden group-data-[collapsible=icon]:justify-center"
        >
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
            <span className="text-sm font-bold">P</span>
          </div>
          <BrandWordmark className="text-2xl font-semibold truncate group-data-[collapsible=icon]:hidden" />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Management</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleMenuItems.map((item) => (
                <NavItem
                  key={item.title}
                  item={item}
                  collapsed={collapsed}
                  pathname={pathname}
                />
              ))}
              {role === "admin" && (
                <NavItem
                  item={premiumItem}
                  collapsed={collapsed}
                  pathname={pathname}
                />
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Moderation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {documentItems.map((item) => (
                <NavItem
                  key={item.title}
                  item={item}
                  collapsed={collapsed}
                  pathname={pathname}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-2"></SidebarFooter>
    </Sidebar>
  );
}
