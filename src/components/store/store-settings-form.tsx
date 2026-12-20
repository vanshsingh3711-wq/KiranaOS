"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, MessageCircle } from "lucide-react";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import { SUPPORTED_LOCALES, type Locale } from "@/i18n/types";
import type { StoreProfileDto } from "@/modules/store/service";
import type { WhatsAppConfigStatus } from "@/modules/whatsapp/whatsapp.service";

export function StoreSettingsForm({
  initialStore,
  whatsappConfig,
}: {
  initialStore: StoreProfileDto;
  whatsappConfig?: WhatsAppConfigStatus;
}) {
  const { setLocale, t } = useLocale();
  const { toast } = useToast();

  const [name, setName] = React.useState(initialStore.name);
  const [phone, setPhone] = React.useState(initialStore.phone ?? "");
  const [email, setEmail] = React.useState(initialStore.email ?? "");
  const [upiId, setUpiId] = React.useState(initialStore.upiId ?? "");
  const [address, setAddress] = React.useState(initialStore.address ?? "");
  const [gstRegistrationType, setGstRegistrationType] = React.useState(
    initialStore.gstRegistrationType,
  );
  const [gstin, setGstin] = React.useState(initialStore.gstin ?? "");
  const [defaultLocale, setDefaultLocale] = React.useState<Locale>(initialStore.defaultLocale);
  const [receiptHeader, setReceiptHeader] = React.useState(initialStore.receiptHeader ?? "");
  const [receiptFooter, setReceiptFooter] = React.useState(initialStore.receiptFooter ?? "");
  const [expiryAlertDays, setExpiryAlertDays] = React.useState(String(initialStore.expiryAlertDays));
  const [defaultMinStock, setDefaultMinStock] = React.useState(initialStore.defaultMinStock);
  const [allowNegativeStock, setAllowNegativeStock] = React.useState(
    initialStore.allowNegativeStock,
  );
  const [autoSendWhatsAppBill, setAutoSendWhatsAppBill] = React.useState(
    initialStore.autoSendWhatsAppBill,
  );
  const [autoSendWhatsAppReceipt, setAutoSendWhatsAppReceipt] = React.useState(
    initialStore.autoSendWhatsAppReceipt,
  );
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [savedBanner, setSavedBanner] = React.useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    setSavedBanner(false);

    try {
      const res = await fetch("/api/v1/store", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone,
          email,
          upiId,
          address,
          gstRegistrationType,
          gstin,
          defaultLocale,
          receiptHeader,
          receiptFooter,
          expiryAlertDays: Number(expiryAlertDays),
          defaultMinStock: Number(defaultMinStock),
          allowNegativeStock,
          autoSendWhatsAppBill,
          autoSendWhatsAppReceipt,
        }),
      });

      const json = (await res.json()) as {
        ok: boolean;
        data?: StoreProfileDto;
        error?: { message?: string };
      };

      if (!res.ok || !json.ok) {
        setErrorMessage(json.error?.message ?? t.common.errorTitle);
        return;
      }

      setLocale(defaultLocale);
      setSavedBanner(true);
      toast({
        title: t.settings.savedTitle,
        description: t.settings.savedDesc,
      });
    } catch {
      setErrorMessage(t.errors.INTERNAL_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-navy">{t.settings.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t.settings.subtitle}</p>
      </div>

      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <CardTitle className="text-navy">{initialStore.businessName}</CardTitle>
          <CardDescription>
            Store Code: {initialStore.code} · {initialStore.currency} · {initialStore.timezone}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}
            {savedBanner ? (
              <div className="flex items-center gap-2 rounded-md border border-primary/40 bg-accent px-3 py-2 text-sm text-navy">
                <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t.settings.savedDesc}</span>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="store-name" className="text-xs font-semibold text-navy">
                  {t.auth.storeName} *
                </label>
                <Input
                  id="store-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="store-phone" className="text-xs font-semibold text-navy">
                  {t.auth.phone}
                </label>
                <Input
                  id="store-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="store-email" className="text-xs font-semibold text-navy">
                  {t.settings.email}
                </label>
                <Input
                  id="store-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="store-upi-id" className="text-xs font-semibold text-navy">
                  Shop UPI ID (Customer Pay Link)
                </label>
                <Input
                  id="store-upi-id"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value.trim())}
                  placeholder="e.g. shreeganesh@okicici"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="store-locale" className="text-xs font-semibold text-navy">
                  {t.auth.defaultLanguage}
                </label>
                <select
                  id="store-locale"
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
                <label htmlFor="store-address" className="text-xs font-semibold text-navy">
                  {t.auth.address}
                </label>
                <Input
                  id="store-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="store-gst-mode" className="text-xs font-semibold text-navy">
                  {t.auth.gstMode}
                </label>
                <select
                  id="store-gst-mode"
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
                <label htmlFor="store-gstin" className="text-xs font-semibold text-navy">
                  {t.auth.gstin}
                </label>
                <Input
                  id="store-gstin"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  maxLength={15}
                  placeholder="27ABCDE1234F1Z5"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="expiry-days" className="text-xs font-semibold text-navy">
                  {t.settings.expiryAlertDays}
                </label>
                <Input
                  id="expiry-days"
                  type="number"
                  min={1}
                  max={365}
                  value={expiryAlertDays}
                  onChange={(e) => setExpiryAlertDays(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="min-stock" className="text-xs font-semibold text-navy">
                  {t.settings.defaultMinStock}
                </label>
                <Input
                  id="min-stock"
                  type="number"
                  step="0.001"
                  min={0}
                  value={defaultMinStock}
                  onChange={(e) => setDefaultMinStock(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="receipt-header" className="text-xs font-semibold text-navy">
                  {t.settings.receiptHeader}
                </label>
                <Input
                  id="receipt-header"
                  value={receiptHeader}
                  onChange={(e) => setReceiptHeader(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="receipt-footer" className="text-xs font-semibold text-navy">
                  {t.settings.receiptFooter}
                </label>
                <Input
                  id="receipt-footer"
                  value={receiptFooter}
                  onChange={(e) => setReceiptFooter(e.target.value)}
                />
              </div>
            </div>

            <div className="rounded-md border border-border bg-background p-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowNegativeStock}
                  onChange={(e) => setAllowNegativeStock(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-primary"
                />
                <div className="space-y-1">
                  <span className="text-sm font-semibold text-navy">
                    {t.settings.allowNegativeStock}
                  </span>
                  {allowNegativeStock ? (
                    <p className="flex items-center gap-1.5 text-xs text-amber-700">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t.settings.negativeStockWarning}</span>
                    </p>
                  ) : null}
                </div>
              </label>
            </div>

            <div className="space-y-3 rounded-md border border-border bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageCircle className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span className="text-sm font-semibold text-navy">
                    Automatic WhatsApp Notifications
                  </span>
                </div>
                {whatsappConfig ? (
                  <Badge variant={whatsappConfig.configured ? "default" : "secondary"}>
                    {whatsappConfig.mode === "meta"
                      ? "Meta Cloud API Connected"
                      : whatsappConfig.mode === "webhook"
                        ? "Live Webhook Connected"
                        : "Manual wa.me Link Mode"}
                  </Badge>
                ) : null}
              </div>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  id="auto-send-wa-bill"
                  type="checkbox"
                  checked={autoSendWhatsAppBill}
                  onChange={(e) => setAutoSendWhatsAppBill(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-primary"
                />
                <div className="space-y-0.5">
                  <span className="text-sm font-medium text-navy">
                    {t.settings.autoSendWhatsAppBill}
                  </span>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.autoSendWhatsAppBillHint}
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  id="auto-send-wa-receipt"
                  type="checkbox"
                  checked={autoSendWhatsAppReceipt}
                  onChange={(e) => setAutoSendWhatsAppReceipt(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-primary"
                />
                <div className="space-y-0.5">
                  <span className="text-sm font-medium text-navy">
                    {t.settings.autoSendWhatsAppReceipt}
                  </span>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.autoSendWhatsAppReceiptHint}
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={submitting}>
                {submitting ? t.settings.saving : t.settings.saveChanges}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
