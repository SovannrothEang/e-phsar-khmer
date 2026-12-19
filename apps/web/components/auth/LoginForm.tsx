"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2Icon } from "lucide-react";
import { loginSchema } from "@/schemas/login";
import { useAppForm } from "@/components/form/hooks";
import { login } from "@/actions/login";

import { startSocialLogin } from "@/actions/social";
import {
  SOCIAL_CLOSE_POLL_MS,
  SOCIAL_POPUP_FEATURES,
  SOCIAL_POPUP_NAME,
  type SocialProvider,
} from "@/lib/auth/social";
import { requestLoginOtp } from "@/actions/otp";
import { otpFailureMessage } from "@/lib/otp-errors";
import { isLocalPhone, normalizePhone } from "@/lib/phone";
import { getDeviceIdentity } from "@/lib/device";
import { storeOtpRegistration } from "@/lib/otp-registration";
import { isServerRedirect } from "@/lib/next-redirect";
import { toast } from "@/components/ui/sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { SuspendedDialog } from "@/components/auth/SuspendedDialog";
import type { SuspensionInfo } from "@/components/auth/SuspendedDialog";
import { AuthShell } from "@/components/auth/AuthShell";
import {
  FieldDescription,
  FieldGroup,
  FieldSeparator,
} from "@/components/ui/field";
import { FcGoogle } from "react-icons/fc";
import { FaFacebook } from "react-icons/fa";
import { Link, useRouter } from "@/i18n/routing";
import { useLocale } from "next-intl";

type FormData = z.infer<typeof loginSchema>;

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const router = useRouter();
  const locale = useLocale();
  const [socialPending, setSocialPending] = useState<SocialProvider | null>(
    null,
  );
  // Set when the backend refuses a sign-in with 403 ACCOUNT_SUSPENDED.
  const [suspended, setSuspended] = useState<SuspensionInfo | null>(null);
  // Covers the window `isSubmitting` does not: a successful login resolves by
  // rejecting with the redirect signal, so the form re-arms before the route
  // has swapped. Left `true` on success, cleared on every failure.
  const [signingIn, setSigningIn] = useState(false);
  const closePoll = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closePoll.current !== null) {
        window.clearInterval(closePoll.current);
        closePoll.current = null;
      }
    };
  }, []);

  async function handleSocial(provider: SocialProvider) {
    setSocialPending(provider);

    // Opened synchronously inside the click handler so the browser allows it;
    // the authorize URL is assigned once the server action answers.
    const popup = window.open(
      "about:blank",
      SOCIAL_POPUP_NAME,
      SOCIAL_POPUP_FEATURES,
    );

    try {
      const result = await startSocialLogin(provider, "user", locale);

      if (!result.success) {
        popup?.close();
        setSocialPending(null);
        toast.error(result.error);
        return;
      }

      // Popup blocked: fall back to the full-page flow.
      if (!popup) {
        window.location.assign(result.url);
        return;
      }

      // The visitor may have closed the blank window while it was fetching.
      if (popup.closed) {
        setSocialPending(null);
        return;
      }

      popup.location.href = result.url;

      if (closePoll.current !== null) window.clearInterval(closePoll.current);
      closePoll.current = window.setInterval(() => {
        if (!popup.closed) return;
        if (closePoll.current !== null) {
          window.clearInterval(closePoll.current);
          closePoll.current = null;
        }
        setSocialPending(null);
      }, SOCIAL_CLOSE_POLL_MS);
    } catch {
      popup?.close();
      setSocialPending(null);
      toast.error("Could not start sign-in.");
    }
  }

  const form = useAppForm({
    defaultValues: {
      login: "",
      password: "",
    } satisfies FormData as FormData,
    validators: {
      onSubmit: loginSchema,
      onChange: loginSchema,
    },
    onSubmit: async ({ value }) => {
      if (signingIn) return;
      setSigningIn(true);

      // Phone identifiers (local 0… format) log in via OTP — the backend
      // validates the password first and only then sends the code.
      if (isLocalPhone(value.login)) {
        const phone = normalizePhone(value.login);
        if (!phone) {
          toast.error("Invalid phone number.");
          setSigningIn(false);
          return;
        }
        const result = await requestLoginOtp(phone, value.password);
        if (result.success) {
          storeOtpRegistration({
            mode: "login",
            phone,
            password: value.password,
            retryAfterSeconds: result.retryAfterSeconds,
          });
          toast.success("Code sent to your phone.", { position: "top-right" });
          router.push({ pathname: "/otp", query: { phone } });
          return;
        }
        // Same readable cooldown / daily-cap copy as the verify page.
        toast.error(otpFailureMessage(result, "Login failed."));
        setSigningIn(false);
        return;
      }

      const device = getDeviceIdentity();
      try {
        // A successful login redirects to /me FROM the action: the call
        // rejects with the framework's redirect signal while it navigates, so
        // there is no success value. Only a real failure returns an error. The
        // E2E device is registered by the provider on the destination page.
        const result = await login(value, device ?? undefined);
        if (result && !result.success) {
          if ("suspended" in result && result.suspended) {
            setSuspended(result.suspended);
          } else {
            toast.error(result.error || "Login failed.");
          }
        }
      } catch (error) {
        if (isServerRedirect(error)) return;
        toast.error("Failed to log in. Please try again.");
      }
      setSigningIn(false);
    },
  });

  return (
    <div className={className} {...props}>
      <AuthShell
        title="Login to manage ads or post free ad"
        footer={
          <>
            Don&apos;t have an account? <Link href="/register">Sign up</Link>
          </>
        }
        below={
          <FieldDescription className="px-2 text-center">
            By continue, you agree to our{" "}
            <Link
              href="/posting-rule"
              className="hover:text-blue-500 hover:underline cursor-pointer"
            >
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link
              href="/privacy-policy"
              className="hover:text-blue-500 hover:underline cursor-pointer"
            >
              Privacy Policy
            </Link>
            .
          </FieldDescription>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            form.handleSubmit();
          }}
        >
          <FieldGroup>
            <form.AppField name="login">
              {(field) => (
                <field.Input
                  label="Phone Number, Username or Email"
                  required={true}
                />
              )}
            </form.AppField>

            <form.AppField name="password">
              {(field) => (
                <field.Input label="Password" type="password" required={true} />
              )}
            </form.AppField>

            <Link
              href="/forgot-password"
              className="inline-block text-right type-body-sm underline-offset-2 hover:underline"
            >
              Forgot Password / Account
            </Link>

            <Button
              type="submit"
              disabled={socialPending !== null || signingIn}
              aria-busy={signingIn}
              className="h-10 w-full rounded-sm bg-orange-500 hover:bg-orange-600 text-white cursor-pointer"
            >
              {signingIn ? (
                <>
                  <Loader2Icon className="h-4 w-4 animate-spin" />
                  Logging in…
                </>
              ) : (
                "Login"
              )}
            </Button>

            <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">
              Or continue with
            </FieldSeparator>

            <div className="grid grid-cols-2 gap-4">
              <Button
                variant="outline"
                type="button"
                onClick={() => handleSocial("facebook")}
                disabled={socialPending !== null}
                aria-busy={socialPending === "facebook"}
                className="h-10 !w-full rounded-lg cursor-pointer"
              >
                {socialPending === "facebook" ? (
                  <Loader2Icon className="h-5 w-5 animate-spin text-blue-500" />
                ) : (
                  <FaFacebook className="text-blue-500 scale-150" />
                )}
                <span className="sr-only">Login with Meta</span>
              </Button>
              <Button
                variant="outline"
                type="button"
                onClick={() => handleSocial("google")}
                disabled={socialPending !== null}
                aria-busy={socialPending === "google"}
                className="h-10 !w-full rounded-lg cursor-pointer"
              >
                {socialPending === "google" ? (
                  <Loader2Icon className="h-5 w-5 animate-spin text-[#00a0e9]" />
                ) : (
                  <FcGoogle className="h-5 w-5 scale-150" />
                )}
                <span className="sr-only">Login with Google</span>
              </Button>
            </div>
          </FieldGroup>
        </form>
      </AuthShell>

      <SuspendedDialog info={suspended} onClose={() => setSuspended(null)} />
    </div>
  );
}
