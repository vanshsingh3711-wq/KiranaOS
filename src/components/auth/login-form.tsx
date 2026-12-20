"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Store } from "lucide-react";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/locale-provider";
import { SUPPORTED_LOCALES, type Locale } from "@/i18n/types";
import { cn } from "@/lib/utils";

export function LoginForm({
  appName,
  needsInitialSetup = false,
}: {
  appName: string;
  needsInitialSetup?: boolean;
}) {
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  const [storeCode, setStoreCode] = React.useState("");
  const [showStoreCode, setShowStoreCode] = React.useState(false);
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const storeCodeInputRef = React.useRef<HTMLInputElement | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const payload: { username: string; password: string; storeCode?: string } = {
        username,
        password,
      };
      const trimmedCode = storeCode.trim().toUpperCase();
      if (trimmedCode) {
        payload.storeCode = trimmedCode;
      }

      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { user?: { preferredLocale?: Locale } };
        error?: {
          message?: string;
          details?: { requiresStoreCode?: boolean };
        };
      };

      if (!res.ok || !json.ok) {
        if (json.error?.details?.requiresStoreCode) {
          setShowStoreCode(true);
          window.setTimeout(() => storeCodeInputRef.current?.focus(), 0);
        }
        setErrorMessage(json.error?.message ?? t.errors.UNAUTHENTICATED);
        return;
      }

      const pref = json.data?.user?.preferredLocale;
      if (pref) {
        setLocale(pref);
      }
      router.push("/");
      router.refresh();
    } catch {
      setErrorMessage(t.errors.INTERNAL_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-md border-border bg-card shadow-sm">
      <CardHeader className="rounded-t-lg border-b border-border bg-navy text-navy-foreground">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle className="text-white">{appName}</CardTitle>
              <CardDescription className="text-white/75">{t.auth.loginTitle}</CardDescription>
            </div>
          </div>

          <div className="inline-flex rounded-md border border-white/15 bg-white/5 p-0.5">
            {SUPPORTED_LOCALES.map((loc) => (
              <button
                key={loc.code}
                type="button"
                onClick={() => setLocale(loc.code)}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                  locale === loc.code
                    ? "bg-primary text-primary-foreground"
                    : "text-white/75 hover:text-white",
                )}
              >
                {loc.shortLabel}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-6">
        {needsInitialSetup ? (
          <div className="mb-4 rounded-md border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
            No store has been configured yet.{" "}
            <Link href="/setup" className="font-semibold underline">
              Create your store &amp; Owner account first →
            </Link>
          </div>
        ) : null}
        <p className="mb-4 text-sm text-muted-foreground">{t.auth.loginSubtitle}</p>
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}

          <div className="space-y-1.5">
            <label htmlFor="login-username" className="text-xs font-semibold text-navy">
              {t.auth.username}
            </label>
            <Input
              id="login-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
              autoComplete="username"
              placeholder="owner"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="text-xs font-semibold text-navy">
              {t.auth.password}
            </label>
            <Input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>

          {showStoreCode ? (
            <div className="space-y-1.5">
              <label htmlFor="login-store-code" className="text-xs font-semibold text-navy">
                {t.auth.storeCode}
              </label>
              <Input
                ref={storeCodeInputRef}
                id="login-store-code"
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value.toUpperCase())}
                placeholder="MAIN-01"
                autoComplete="organization"
              />
              <p className="text-[11px] text-muted-foreground">{t.auth.storeCodeHint}</p>
            </div>
          ) : (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowStoreCode(true)}
                className="text-xs font-medium text-primary hover:underline"
              >
                + {t.auth.storeCode}
              </button>
            </div>
          )}

          <Button type="submit" disabled={submitting} className="w-full" size="lg">
            {submitting ? t.auth.signingIn : t.auth.signIn}
          </Button>

          <div className="border-t border-border pt-3 text-center text-xs text-muted-foreground">
            New kirana shop?{" "}
            <Link
              href="/onboarding"
              className="font-semibold text-navy underline-offset-4 hover:text-primary hover:underline"
            >
              Register your store on {appName} →
            </Link>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
