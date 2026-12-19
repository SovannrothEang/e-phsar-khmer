"use client";

import { useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { AlertCircle, KeyRound, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useE2eBackupContext } from "@/components/chat/e2e-backup-provider";

/**
 * Chat-history backup banners for the thread column. The backup itself (and
 * every dialog) lives in the app-wide E2eBackupProvider; this panel only
 * surfaces state and opens the provider's flows.
 */
const timeSnapshot = () => Date.now();
const timeServerSnapshot = () => 0;
const subscribeTime = () => () => undefined;

export function E2eBackupPanel({ hasHistory }: { hasHistory: boolean }) {
  const t = useTranslations("Chat.backup");
  const tMessage = useTranslations("Chat.message");
  const format = useFormatter();
  const nowMs = useSyncExternalStore(
    subscribeTime,
    timeSnapshot,
    timeServerSnapshot,
  );
  const backup = useE2eBackupContext();

  if (!backup) return null;
  const { state } = backup;

  if (hasHistory && state?.kind === "locked") {
    const lockedOut = Boolean(
      state.lockedUntil &&
        new Date(state.lockedUntil).getTime() > nowMs,
    );
    return (
      <div className="border-b border-border bg-muted/60 px-4 py-3 shrink-0">
        <div className="flex items-start gap-2">
          <KeyRound
            className="size-4 text-muted-foreground mt-0.5 shrink-0"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="type-nav text-foreground">
              {state.hasPasscode
                ? t("lockedTitle")
                : t("lockedNoPasscodeTitle")}
            </p>
            <p className="type-meta text-muted-foreground">
              {state.hasPasscode
                ? t("lockedDescription")
                : t("lockedNoPasscode")}
              {state.hasPasscode && lockedOut && state.lockedUntil
                ? ` ${t("lockedOut", {
                    time: format.dateTime(new Date(state.lockedUntil), {
                      timeStyle: "short",
                    }),
                  })}`
                : null}
            </p>
            {state.hasPasscode && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                disabled={lockedOut}
                onClick={backup.openRestore}
              >
                {t("enterPasscode")}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (hasHistory && state?.kind === "error") {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/60 px-4 py-2">
        <AlertCircle className="size-4 shrink-0 text-destructive" />
        <span className="min-w-0 flex-1 type-meta text-muted-foreground">
          {t("genericError")}
        </span>
        <Button size="sm" variant="outline" onClick={backup.retry}>
          {tMessage("retry")}
        </Button>
      </div>
    );
  }

  if (state?.kind === "ready" && backup.lastRestoredCount !== null) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/60 px-4 py-2 type-meta text-muted-foreground">
        <ShieldCheck className="size-4 text-green-600 dark:text-green-400" />
        <span>{t("restored", { count: backup.lastRestoredCount })}</span>
      </div>
    );
  }

  return null;
}