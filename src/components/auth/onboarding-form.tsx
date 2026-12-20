"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Globe, Store } from "lucide-react";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/locale-provider";
import { SUPPORTED_LOCALES, type Locale } from "@/i18n/types";
import { cn } from "@/lib/utils";

function previewSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function OnboardingForm({ appName }: { appName: string }) {
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();

  const [businessName, setBusinessName] = React.useState("");
  const [storeName, setStoreName] = React.useState("");
  const [storeSlug, setStoreSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [storeCode, setStoreCode] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [address, setAddress] = React.useState("");
  const [gstRegistrationType, setGstRegistrationType] = React.useState<
    "UNREGISTERED" | "COMPOSITION" | "REGULAR"
  >("UNREGISTERED");
  const [gstin, setGstin] = React.useState("");
  const [defaultLocale, setDefaultLocale] = React.useState<Locale>(locale);
  const [planCode, setPlanCode] = React.useState<"CORE" | "CORE_ONLINE">("CORE_ONLINE");
  const [ownerName, setOwnerName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  function handleStoreNameChange(val: string) {
    setStoreName(val);
    if (!slugEdited) {
      setStoreSlug(previewSlug(val));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await fetch("/api/v1/onboarding/tenant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName,
          storeName,
          storeSlug,
          storeCode,
          phone,
          email,
          address,
          gstRegistrationType,
          gstin,
          defaultLocale,
          planCode,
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
      <CardHeader className="rounded-t-lg border-b border-border bg-navy text-navy-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Store className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle className="text-white">
                {appName} — Register Your Kirana Store
              </CardTitle>
              <CardDescription className="text-white/75">
                Launch your isolated shop workspace, inventory, Khata ledger, and optional Online Store.
              </CardDescription>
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
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setPlanCode("CORE")}
              className={cn(
                "rounded-lg border p-3 text-left transition-colors",
                planCode === "CORE"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border bg-card hover:bg-muted/30",
              )}
            >
              <div className="text-sm font-semibold text-navy">Core POS &amp; Khata</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Counter billing, Quick Sell, stock, purchases, Udhaar &amp; GST reports.
              </p>
            </button>
            <button
              type="button"
              onClick={() => setPlanCode("CORE_ONLINE")}
              className={cn(
                "rounded-lg border p-3 text-left transition-colors",
                planCode === "CORE_ONLINE"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border bg-card hover:bg-muted/30",
              )}
            >
              <div className="flex items-center gap-1.5 text-sm font-semibold text-navy">
                <Globe className="h-4 w-4 text-primary" aria-hidden="true" />
                Core + Online Grocery Store
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Everything in Core plus customer storefront `/store/your-shop` &amp; online orders.
              </p>
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="onb-biz" className="text-xs font-semibold text-navy">
                {t.auth.businessName} *
              </label>
              <Input
                id="onb-biz"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                required
                placeholder="e.g., Laxmi Super Market"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-store" className="text-xs font-semibold text-navy">
                {t.auth.storeName} *
              </label>
              <Input
                id="onb-store"
                value={storeName}
                onChange={(e) => handleStoreNameChange(e.target.value)}
                required
                placeholder="e.g., Laxmi Kirana & Dairy"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-slug" className="text-xs font-semibold text-navy">
                Storefront URL Slug (Optional)
              </label>
              <Input
                id="onb-slug"
                value={storeSlug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setStoreSlug(e.target.value.toLowerCase());
                }}
                placeholder="laxmi-kirana-dairy"
              />
              <p className="text-[11px] text-muted-foreground">
                Store URL: /store/{storeSlug || "your-shop-slug"}
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-code" className="text-xs font-semibold text-navy">
                Store Login Code (Optional)
              </label>
              <Input
                id="onb-code"
                value={storeCode}
                onChange={(e) => setStoreCode(e.target.value.toUpperCase())}
                placeholder="Auto-generated if blank"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-phone" className="text-xs font-semibold text-navy">
                {t.auth.phone}
              </label>
              <Input
                id="onb-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9876543210"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-email" className="text-xs font-semibold text-navy">
                Business Email (Optional)
              </label>
              <Input
                id="onb-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="shop@example.com"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-locale" className="text-xs font-semibold text-navy">
                {t.auth.defaultLanguage}
              </label>
              <select
                id="onb-locale"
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

            <div className="space-y-1.5">
              <label htmlFor="onb-gst-mode" className="text-xs font-semibold text-navy">
                {t.auth.gstMode}
              </label>
              <select
                id="onb-gst-mode"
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
              <label htmlFor="onb-gstin" className="text-xs font-semibold text-navy">
                {t.auth.gstin}
              </label>
              <Input
                id="onb-gstin"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                maxLength={15}
                placeholder="27ABCDE1234F1Z5"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-address" className="text-xs font-semibold text-navy">
                {t.auth.address}
              </label>
              <Input
                id="onb-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop No. 4, Market Road"
              />
            </div>
          </div>

          <div className="border-t border-border pt-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="onb-owner" className="text-xs font-semibold text-navy">
                  {t.auth.ownerName} *
                </label>
                <Input
                  id="onb-owner"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  required
                  placeholder="Ramesh Kulkarni"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="onb-username" className="text-xs font-semibold text-navy">
                  {t.auth.username} *
                </label>
                <Input
                  id="onb-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  required
                  autoComplete="username"
                  placeholder="owner"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="onb-password" className="text-xs font-semibold text-navy">
                  {t.auth.password} * (8+ chars)
                </label>
                <Input
                  id="onb-password"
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
              className="text-xs font-semibold text-navy underline-offset-4 hover:text-primary hover:underline"
            >
              Already registered? Sign In →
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
