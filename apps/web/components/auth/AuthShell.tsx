import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { FieldDescription } from "@/components/ui/field";

/**
 * The one card shell behind Login, Register and Forgot Password: same width,
 * vertical centring, mobile padding and heading, plus a cross-link line and an
 * optional note under the card.
 */
export function AuthShell({
  title,
  children,
  footer,
  below,
}: {
  title: string;
  children: ReactNode;
  /** Cross-link inside the card, e.g. "Already have an account? Login". */
  footer?: ReactNode;
  /** Small print under the card, e.g. the terms line. */
  below?: ReactNode;
}) {
  return (
    <div className="flex min-h-[calc(100svh-144px)] flex-col items-center justify-center bg-muted px-4 py-6 md:p-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <Card className="rounded-sm bg-card p-0">
          <CardContent className="p-6 md:p-8">
            <h1 className="type-page-title mb-6 text-center text-foreground">
              {title}
            </h1>
            {children}
            {footer && (
              <FieldDescription className="mt-6 text-center">
                {footer}
              </FieldDescription>
            )}
          </CardContent>
        </Card>
        {below}
      </div>
    </div>
  );
}
