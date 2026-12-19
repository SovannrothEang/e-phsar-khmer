import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Building2,
  Car,
  Crown,
  LayoutGrid,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/routing";
import { Button } from "@/components/ui/button";
import { Breadcrumbs } from "@/components/common/Breadcrumbs";
import {
  getMySubscriptions,
  getSubscriptionCatalog,
} from "@/actions/subscriptions";
import type { SubscriptionCatalogItem } from "@/types/subscription";
import {
  activeSubscriptions,
  daysUntil,
  priceFor,
} from "@/lib/subscription-pricing";

/** Group slugs are admin-defined, so the icon is matched by keyword. */
const GROUP_ICONS: [RegExp, LucideIcon][] = [
  [/\b(auto|cars?|vehicles?|motor)/, Car],
  [/property|real|house|land/, Building2],
  [/job|work|career/, Briefcase],
  [/phone|electronic|gadget/, Smartphone],
  [/general|other|all/, LayoutGrid],
];

function groupIcon(slug: string): LucideIcon {
  return GROUP_ICONS.find(([pattern]) => pattern.test(slug))?.[1] ?? Crown;
}

function money(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** The cheapest term in the group, and the best limits any of its tiers offer. */
function groupPreview(items: SubscriptionCatalogItem[]) {
  const cheapest = items.reduce((best, item) =>
    priceFor(item) < priceFor(best) ? item : best,
  );
  return {
    from: priceFor(cheapest),
    term: cheapest.termName,
    ads: Math.max(...items.map((item) => item.ads)),
    photos: Math.max(...items.map((item) => item.photos)),
    renews: Math.max(...items.map((item) => item.renews)),
  };
}

export default async function PremiumAccountPage() {
  const [catalog, subscriptions] = await Promise.all([
    getSubscriptionCatalog().catch(() => []),
    getMySubscriptions().catch(() => []),
  ]);
  // One subscription per group, held side by side.
  const heldByGroup = new Map(
    activeSubscriptions(subscriptions).flatMap((item) =>
      item.groupId ? [[item.groupId, item]] : [],
    ),
  );

  // The catalog arrives in admin sort order, so first-seen order is the
  // order the groups are listed in.
  const groups = new Map<
    string,
    { id: string; name: string; slug: string; description: string | null }
  >();
  for (const item of catalog) {
    if (!groups.has(item.groupId)) {
      groups.set(item.groupId, {
        id: item.groupId,
        name: item.groupName,
        slug: item.groupSlug,
        description: item.groupDescription,
      });
    }
  }

  return (
    <div className="min-h-screen bg-muted pb-10">
      <div className="mx-auto max-w-7xl px-4 py-4">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Profile", href: "/me" },
            { label: "Membership", href: "/me/membership" },
            { label: "Premium Account" },
          ]}
        />
      </div>

      <main className="mx-auto max-w-5xl px-4">
        <div className="space-y-6 py-4">
          <div className="space-y-2">
            <h1 className="type-page-title">
              Increase your sales with PhsarKhmer Premium Service!
            </h1>
            <p className="type-body-sm text-muted-foreground">
              Choose the right category for your ads and start selling faster.
            </p>
          </div>

          {groups.size === 0 ? (
            <div className="rounded-sm border bg-card p-10 text-center">
              <h2 className="type-card-heading text-foreground">
                No plans available
              </h2>
              <p className="type-body-sm mt-1 text-muted-foreground">
                Please check back later.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[...groups.values()].map((group) => {
                const mine = heldByGroup.get(group.id);
                const Icon = groupIcon(group.slug);
                const preview = groupPreview(
                  catalog.filter((item) => item.groupId === group.id),
                );
                const chips = [
                  [preview.ads, `Up to ${preview.ads} ads`],
                  [preview.photos, `${preview.photos} photos per ad`],
                  [preview.renews, `${preview.renews} renews`],
                ].flatMap(([count, label]) => (count ? [String(label)] : []));
                return (
                  <section
                    key={group.id}
                    className="flex flex-col gap-4 rounded-sm border bg-card p-5 shadow-sm transition-shadow hover:shadow-md"
                  >
                    <div className="flex items-start gap-3">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                        <Icon className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <h2 className="type-card-heading">{group.name}</h2>
                        {mine && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 type-meta font-semibold text-emerald-700 dark:text-emerald-400">
                            <BadgeCheck className="size-3" />
                            {mine.packageName ?? "Active"} ·{" "}
                            {daysUntil(mine.expiresAt)} days left
                          </span>
                        )}
                      </div>
                    </div>

                    {group.description && (
                      <p className="type-body-sm text-muted-foreground">
                        {group.description}
                      </p>
                    )}

                    <div>
                      <span className="type-meta text-muted-foreground">
                        From{" "}
                      </span>
                      <span className="type-page-title tabular-nums text-brand">
                        ${money(preview.from)}
                      </span>
                      <span className="type-meta text-muted-foreground">
                        {" "}
                        / {preview.term}
                      </span>
                    </div>

                    <ul className="flex flex-wrap gap-2">
                      {chips.map((chip) => (
                        <li
                          key={chip}
                          className="rounded-full bg-muted px-2.5 py-1 type-meta text-foreground"
                        >
                          {chip}
                        </li>
                      ))}
                    </ul>

                    <Button
                      asChild
                      variant={mine ? "outline" : "default"}
                      className={
                        mine
                          ? "mt-auto h-10 rounded-sm"
                          : "mt-auto h-10 rounded-sm bg-cta text-white hover:bg-cta/80"
                      }
                    >
                      <Link
                        href={{
                          pathname: "/premium-account/[category]",
                          params: { category: group.slug },
                        }}
                      >
                        {mine ? "Upgrade" : "Subscribe"}
                        <ArrowRight className="size-4" />
                      </Link>
                    </Button>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
