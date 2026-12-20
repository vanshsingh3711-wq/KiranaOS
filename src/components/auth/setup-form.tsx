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

export function SetupForm({ appName }: { appName: string }) {
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();

  const [businessName, setBusinessName] = React.useState("");
  const [storeName, setStoreName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [gstRegistrationType, setGstRegistrationType] = React.useState<
    "UNREGISTERED" | "COMPOSITION" | "REGULAR"
  >("UNREGISTERED");
  const [gstin, setGstin] = React.useState("");
  const [defaultLocale, setDefaultLocale] = React.useState<Locale>(locale);
  const [ownerName, setOwnerName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/v1/bootstrap/owner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName,
          storeName,
          phone,
          address,
          gstRegistrationType,
          gstin,
          defaultLocale,
          ownerName,
          username,
          password,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setErrorMessage(json.error?.message ?? t.common.errorTitle);
        return;
      }
      setLocale(defaultLocale);
      router.push("/");
      router.refresh();
    } catch {
      setErrorMessage(t.errors.INTERNAL_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-2xl border-border bg-card shadow-sm">
      <CardHeader className="border-b border-border bg-navy text-navy-foreground rounded-t-lg">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Store className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle className="text-white">
              {appName} — {t.auth.setupTitle}
            </CardTitle>
            <CardDescription className="text-white/75">{t.auth.setupSubtitle}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="businessName" className="text-xs font-semibold text-navy">
                {t.auth.businessName} *
              </label>
              <Input
                id="businessName"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                required
                placeholder="e.g., Shree Ganesh Enterprises"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="storeName" className="text-xs font-semibold text-navy">
                {t.auth.storeName} *
              </label>
              <Input
                id="storeName"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                required
                placeholder="e.g., Ganesh Kirana & Supermart"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="phone" className="text-xs font-semibold text-navy">
                {t.auth.phone}
              </label>
              <Input
                id="phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g., 9876543210"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="defaultLocale" className="text-xs font-semibold text-navy">
                {t.auth.defaultLanguage}
              </label>
              <select
                id="defaultLocale"
                value={defaultLocale}
                onChange={(e) => setDefaultLocale(e.target.value as Locale)}
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="address" className="text-xs font-semibold text-navy">
                {t.auth.address}
              </label>
              <Input
                id="address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop No. 4, Main Market Road"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="gstMode" className="text-xs font-semibold text-navy">
                {t.auth.gstMode}
              </label>
              <select
                id="gstMode"
                value={gstRegistrationType}
                onChange={(e) =>
                  setGstRegistrationType(
                    e.target.value as "UNREGISTERED" | "COMPOSITION" | "REGULAR",
                  )
                }
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="UNREGISTERED">Unregistered (Non-GST)</option>
                <option value="COMPOSITION">Composition Scheme</option>
                <option value="REGULAR">Regular GST Registered</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="gstin" className="text-xs font-semibold text-navy">
                {t.auth.gstin}
              </label>
              <Input
                id="gstin"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                maxLength={15}
                placeholder="27ABCDE1234F1Z5"
              />
            </div>
          </div>

          <div className="border-t border-border pt-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="ownerName" className="text-xs font-semibold text-navy">
                  {t.auth.ownerName} *
                </label>
                <Input
                  id="ownerName"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  required
                  placeholder="Ramesh Kulkarni"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="username" className="text-xs font-semibold text-navy">
                  {t.auth.username} *
                </label>
                <Input
                  id="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  required
                  autoComplete="username"
                  placeholder="owner"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password" className="text-xs font-semibold text-navy">
                  {t.auth.password} * (8+ chars)
                </label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Link
              href="/login"
              className="text-xs font-semibold text-navy underline-offset-4 hover:text-[#16B8A6] hover:underline"
            >
              Already have an account? Go to Sign In →
            </Link>
            <Button type="submit" disabled={submitting} size="lg">
              {submitting ? t.auth.creatingStore : t.auth.createStore}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
