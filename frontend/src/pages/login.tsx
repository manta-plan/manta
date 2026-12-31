// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { Checkbox } from "@base-ui/react/checkbox";
import type { SubmitEvent } from "react";
import { useState } from "react";
import useSWR from "swr";
import { FiAlertCircle, FiCheck, FiClock, FiRefreshCw, FiUser } from "react-icons/fi";
import { Link } from "wouter";
import { getAuthConfig, login, loginAsGuest } from "../features/auth/api";
import { AuthButton } from "../features/auth/components/auth-button";
import { AuthTextField } from "../features/auth/components/auth-text-field";
import { MantaLogo } from "../features/auth/components/manta-logo";
import { isSessionExpired } from "../features/auth/session";
import { getGuestSignInErrorMessage, getSignInErrorMessage } from "../features/auth/sign-in-errors";

// The photo's average color, so the page never flashes from the app
// background to the photo once it loads on a slow network.
const authBackgroundColor = "#42645e";

const betaSignUpUrl =
  "https://docs.google.com/forms/d/1a3C9lAmR_fnGccWKxNfFPi3d55-S6RnhZavn2dKfPYA/viewform";

export function LoginPage() {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isBackgroundLoaded, setIsBackgroundLoaded] = useState(false);
  // Which sign-in is in flight, so only its button shows a spinner while both
  // are disabled.
  const [pendingSignIn, setPendingSignIn] = useState<"password" | "guest" | null>(null);
  const isSigningIn = pendingSignIn !== null;
  const [signInError, setSignInError] = useState<string | null>(null);
  // Guest login is off on instances that only known users may sign in to. The
  // button stays hidden until the backend says it is on, and stays hidden if
  // that can't be read (the backend refuses guest logins there anyway).
  const { data: authConfig } = useSWR("/v1/auth/config", getAuthConfig, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const isGuestLoginEnabled = authConfig?.guest_login_enabled === true;

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);

    setPasswordVisible(false);
    setPendingSignIn("password");
    setSignInError(null);

    try {
      await login({
        username: String(formData.get("username") ?? "").trim(),
        password: String(formData.get("password") ?? ""),
        remember: formData.get("remember") === "on",
      });
    } catch (error) {
      setSignInError(getSignInErrorMessage(error));
      setPendingSignIn(null);
    }
  }

  async function handleGuestSignIn() {
    setPasswordVisible(false);
    setPendingSignIn("guest");
    setSignInError(null);

    try {
      // Like a password login, the session update moves the router on.
      await loginAsGuest();
    } catch (error) {
      setSignInError(getGuestSignInErrorMessage(error));
      setPendingSignIn(null);
    }
  }

  return (
    <main
      className="relative flex min-h-svh w-full items-center justify-center overflow-hidden px-6 py-10"
      style={{ backgroundColor: authBackgroundColor }}
    >
      <img
        src="/auth-background.jpg"
        alt=""
        aria-hidden="true"
        fetchPriority="high"
        onLoad={() => setIsBackgroundLoaded(true)}
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
          isBackgroundLoaded ? "opacity-100" : "opacity-0"
        }`}
      />
      <div className="absolute inset-0 bg-slate-900/25" aria-hidden="true" />

      {/* A fixed light card: the wordmark's dark text needs a guaranteed light backdrop.
          No backdrop-blur: with it, Chrome left the guest button's old label on
          screen behind "Signing in..." when the button was disabled. */}
      <section className="auth-card-enter relative w-full max-w-sm rounded-lg bg-white/95 p-6 shadow-2xl">
        <div className="auth-logo-enter mb-6 flex justify-center">
          <MantaLogo markHeight={28} />
        </div>

        <h1 className="mb-4 text-center text-[13px] font-medium text-slate-600">
          Log in to your account
        </h1>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <AuthTextField
            label="Username"
            name="username"
            type="text"
            autoComplete="username"
            placeholder="Enter username"
          />
          <AuthTextField
            label="Password"
            name="password"
            type="password"
            visible={passwordVisible}
            onToggle={() => setPasswordVisible((shown) => !shown)}
            autoComplete="current-password"
            placeholder="••••••••"
          />

          <label className="flex w-fit cursor-pointer items-center gap-2 text-[12px] text-slate-600">
            {/* value="on" because Base UI's hidden input otherwise submits an empty string. */}
            <Checkbox.Root
              name="remember"
              value="on"
              defaultChecked
              className="data-[checked]:border-primary focus-visible:ring-primary flex size-4 shrink-0 items-center justify-center rounded border border-slate-300 bg-white transition-colors outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
            >
              <Checkbox.Indicator className="text-primary flex">
                <FiCheck className="size-3" strokeWidth={3} aria-hidden="true" />
              </Checkbox.Indicator>
            </Checkbox.Root>
            Stay signed in
          </label>

          {signInError !== null ? (
            <p
              className="flex items-start gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700"
              role="alert"
            >
              <FiAlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {signInError}
            </p>
          ) : isSessionExpired() ? (
            <p
              className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800"
              role="status"
            >
              <FiClock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Your session expired. Log in again to continue.
            </p>
          ) : null}

          <AuthButton
            type="submit"
            variant="primary"
            disabled={isSigningIn}
            className="mt-2"
            icon={
              pendingSignIn === "password" ? (
                <FiRefreshCw className="size-4 animate-spin" aria-hidden="true" />
              ) : undefined
            }
          >
            {pendingSignIn === "password" ? "Signing in..." : "Log In"}
          </AuthButton>
        </form>

        {isGuestLoginEnabled ? (
          <div className="auth-guest-enter">
            <div className="my-4 flex items-center gap-3 text-[11px] tracking-wide text-slate-600 uppercase">
              <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
              or
              <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
            </div>

            <AuthButton
              variant="secondary"
              disabled={isSigningIn}
              onClick={handleGuestSignIn}
              icon={
                pendingSignIn === "guest" ? (
                  <FiRefreshCw className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FiUser className="size-4" aria-hidden="true" />
                )
              }
            >
              {pendingSignIn === "guest" ? "Signing in..." : "Continue as guest"}
            </AuthButton>
          </div>
        ) : null}

        <p className="mt-4 text-center text-[12px] text-slate-600">
          No account yet?{" "}
          <a
            href={betaSignUpUrl}
            target="_blank"
            rel="noreferrer"
            className="text-primary font-medium hover:underline"
          >
            Sign up for the beta.
          </a>
        </p>

        <Link
          href="/privacy"
          className="mt-2 block text-center text-[11px] text-slate-600 hover:text-slate-700 hover:underline"
        >
          Privacy policy
        </Link>
      </section>
    </main>
  );
}
