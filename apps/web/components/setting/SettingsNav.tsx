"use client";

import { Fragment, useState, type ReactNode } from "react";
import { Separator } from "@/components/ui/separator";
import { Link, usePathname } from "@/i18n/routing";
import { ChevronRight } from "lucide-react";
import { Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { LinkedAccountsRows } from "./LinkedAccountsRows";
import { SignOutDialog } from "./SignOutDialog";
import { formatPhoneLocal } from "@/lib/phone";
import type { SettingsUser } from "@/lib/auth/current-user";

const ROW_CLASS =
  "flex w-full items-center justify-between p-3 bg-card hover:bg-background/50 border border-transparent hover:border-border text-left";

type SettingsHref =
  | "/settings/edit-profile"
  | "/settings/change-password"
  | "/settings/change-username"
  | "/settings/change-phone"
  | "/settings/passkeys"
  | "/settings/devices"
  | "/settings/privacy"
  | "/settings/billing-addresses"
  | "/me/subscriptions";

function SettingsRow({
  href,
  label,
  value,
}: {
  href: SettingsHref;
  label: string;
  value?: string;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={{ pathname: href }}
      aria-current={active ? "page" : undefined}
      className={cn(
        ROW_CLASS,
        active && "border-l-[#00a0e9] bg-muted font-medium border-l-2",
      )}
    >
      <p className="px-1">{label}</p>
      <p className="flex items-center gap-1 opacity-50">
        {value}
        <ChevronRight size={24} className="text-gray-300" />
      </p>
    </Link>
  );
}

function Section({
  title,
  tone,
  children,
}: {
  title: string;
  tone?: "danger";
  children: ReactNode;
}) {
  return (
    <section className="mt-4">
      <h3
        className={cn(
          "mb-2 text-sm font-medium",
          tone === "danger" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {title}
      </h3>
      <div
        className={cn(
          "overflow-hidden rounded-sm",
          tone === "danger" && "border border-destructive/30",
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** Rows separated by hairlines; the last one carries none. */
function Rows({ children }: { children: ReactNode[] }) {
  return (
    <>
      {children.map((child, index) => (
        <Fragment key={index}>
          {index > 0 && <Separator />}
          {child}
        </Fragment>
      ))}
    </>
  );
}

/**
 * The grouped settings list shared by the /settings hub and the sub-page rail,
 * so the two cannot drift. The current sub-page's row is highlighted.
 */
export function SettingsNav({ me }: { me?: SettingsUser | null }) {
  const [autoUpdate, setAutoUpdate] = useState(false);
  return (
    <>
      <Section title="Profile">
        <Rows>
          {[
            <SettingsRow
              key="edit"
              href="/settings/edit-profile"
              label="Edit Profile"
            />,
            <SettingsRow
              key="username"
              href="/settings/change-username"
              label="Username"
              value={me?.username ?? ""}
            />,
            <Field
              key="auto"
              orientation="horizontal"
              onClick={() => {
                toast.promise<{ name: string }>(
                  () =>
                    new Promise((resolve) =>
                      setTimeout(() => resolve({ name: "Your store" }), 2000),
                    ),
                  {
                    loading: "Loading...",
                    success: (data) =>
                      `${data.name} setting has been saved successfully`,
                    position: "top-right",
                    error: "Error",
                  },
                );
                setAutoUpdate(!autoUpdate);
              }}
              className={cn(ROW_CLASS, "cursor-pointer transition-colors")}
            >
              <FieldLabel className="cursor-pointer px-1 text-base font-normal">
                Auto Update Profile Picture
              </FieldLabel>
              <Switch
                checked={autoUpdate}
                onCheckedChange={setAutoUpdate}
                className="mr-2 scale-120 data-[state=checked]:bg-[#00a0e9] data-[state=unchecked]:bg-input"
              />
            </Field>,
          ]}
        </Rows>
      </Section>

      <Section title="Sign-in & Security">
        <Rows>
          {[
            <SettingsRow
              key="password"
              href="/settings/change-password"
              label="Change Password"
            />,
            <SettingsRow
              key="phone"
              href="/settings/change-phone"
              label="Activate Phone"
              value={
                me?.primaryPhone ? formatPhoneLocal(me.primaryPhone) : "Add"
              }
            />,
            <LinkedAccountsRows key="linked" me={me} />,
            <SettingsRow
              key="passkeys"
              href="/settings/passkeys"
              label="Passkeys"
            />,
            <SettingsRow
              key="devices"
              href="/settings/devices"
              label="Devices"
            />,
          ]}
        </Rows>
      </Section>

      <Section title="Privacy & Billing">
        <Rows>
          {[
            <SettingsRow
              key="privacy"
              href="/settings/privacy"
              label="Privacy"
            />,
            <SettingsRow
              key="plan"
              href="/me/subscriptions"
              label="Subscription & Plan"
            />,
            <SettingsRow
              key="billing"
              href="/settings/billing-addresses"
              label="Billing Address"
            />,
          ]}
        </Rows>
      </Section>

      <Section title="Danger Zone" tone="danger">
        <DeleteAccountDialog
          username={me?.username ?? ""}
          trigger={
            <button
              className={cn(
                ROW_CLASS,
                "cursor-pointer font-medium text-destructive",
              )}
            >
              <p className="px-1">Delete Account</p>
            </button>
          }
        />
      </Section>

      <div className="mt-4">
        <SignOutDialog
          trigger={
            <button className="group flex h-10 w-full cursor-pointer items-center justify-center rounded-full border border-transparent bg-card p-2.5 transition-colors hover:border-red-500/20 hover:bg-red-700/90">
              <p className="font-medium text-red-500 group-hover:text-white">
                Sign Out
              </p>
            </button>
          }
        />
      </div>
    </>
  );
}
