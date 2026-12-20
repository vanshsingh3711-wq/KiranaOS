"use client";

import * as React from "react";
import { CheckCircle2, Globe, Lock, Truck, Upload } from "lucide-react";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { StorefrontSettingsDto } from "@/modules/store/storefront-settings.service";

interface StorefrontSettingsFormProps {
  hasOnlineStoreEntitlement: boolean;
  planCode: string;
  storeSlug: string;
  initialSettings?: StorefrontSettingsDto | null;
}

export function StorefrontSettingsForm({
  hasOnlineStoreEntitlement,
  planCode,
  storeSlug,
  initialSettings,
}: StorefrontSettingsFormProps) {
  const { toast } = useToast();

  const initialHours =
    (initialSettings?.openingHoursJson as
      | { open?: string; close?: string; note?: string }
      | undefined) ?? {};

  const [slug, setSlug] = React.useState(initialSettings?.slug ?? storeSlug);
  const [storefrontEnabled, setStorefrontEnabled] = React.useState(
    initialSettings?.storefrontEnabled ?? false,
  );
  const [onlineOrderingEnabled, setOnlineOrderingEnabled] = React.useState(
    initialSettings?.onlineOrderingEnabled ?? false,
  );
  const [deliveryEnabled, setDeliveryEnabled] = React.useState(
    initialSettings?.deliveryEnabled ?? true,
  );
  const [pickupEnabled, setPickupEnabled] = React.useState(
    initialSettings?.pickupEnabled ?? true,
  );
  const [minOrderAmount, setMinOrderAmount] = React.useState(
    initialSettings?.minOrderAmount ?? "0.00",
  );
  const [deliveryFee, setDeliveryFee] = React.useState(
    initialSettings?.deliveryFee ?? "0.00",
  );
  const [freeDeliveryAbove, setFreeDeliveryAbove] = React.useState(
    initialSettings?.freeDeliveryAbove ?? "",
  );
  const [pincodesText, setPincodesText] = React.useState(
    (initialSettings?.serviceablePincodes ?? []).join(", "),
  );
  const [estimatedPrepMins, setEstimatedPrepMins] = React.useState(
    String(initialSettings?.estimatedPrepMins ?? 30),
  );
  const [openTime, setOpenTime] = React.useState(
    typeof initialHours.open === "string" ? initialHours.open : "07:00",
  );
  const [closeTime, setCloseTime] = React.useState(
    typeof initialHours.close === "string" ? initialHours.close : "22:00",
  );
  const [hoursNote, setHoursNote] = React.useState(
    typeof initialHours.note === "string" ? initialHours.note : "Open daily",
  );
  const [description, setDescription] = React.useState(initialSettings?.description ?? "");
  const [themeAccentColor, setThemeAccentColor] = React.useState(
    initialSettings?.themeAccentColor ?? "#16B8A6",
  );
  const [logoUrl, setLogoUrl] = React.useState(initialSettings?.logoUrl ?? "");
  const [bannerUrl, setBannerUrl] = React.useState(initialSettings?.bannerUrl ?? "");
  const [uploadingField, setUploadingField] = React.useState<"logo" | "banner" | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [savedOk, setSavedOk] = React.useState(false);

  if (!hasOnlineStoreEntitlement || !initialSettings) {
    return (
      <Card className="border-border bg-card shadow-xs">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="h-5 w-5 text-navy" aria-hidden="true" />
              <CardTitle className="text-navy">Online Grocery Storefront</CardTitle>
            </div>
            <Badge variant="outline" className="gap-1">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Plan: {planCode}
            </Badge>
          </div>
          <CardDescription>
            Launch a customer-facing online grocery storefront at{" "}
            <span className="font-mono text-xs text-navy">/store/{storeSlug}</span> synced directly
            with your shop inventory and POS.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border border-border bg-muted/30 p-4 text-sm text-navy">
            Your workspace is currently on the <strong>{planCode}</strong> plan. All KiranaOS Core
            features (Quick Sell, POS, Inventory, Purchases, Udhaar, Expenses, Reports) work
            normally. Enable the <strong>Online Store</strong> add-on entitlement to activate your
            customer storefront, delivery rules, and incoming online orders.
          </div>
        </CardContent>
      </Card>
    );
  }

  async function handleBrandingUpload(
    field: "logo" | "banner",
    file: File | undefined,
  ): Promise<void> {
    if (!file) return;
    setUploadingField(field);
    setErrorMessage(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("category", "branding");

      const res = await fetch("/api/v1/uploads/store-asset", {
        method: "POST",
        body: formData,
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { url: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data?.url) {
        setErrorMessage(json.error?.message ?? "Failed to upload store image");
        return;
      }

      if (field === "logo") {
        setLogoUrl(json.data.url);
      } else {
        setBannerUrl(json.data.url);
      }
      toast({ title: `${field === "logo" ? "Logo" : "Banner"} uploaded` });
    } catch {
      setErrorMessage("Network error while uploading store asset");
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrorMessage(null);
    setSavedOk(false);

    try {
      const res = await fetch("/api/v1/storefront-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          storefrontEnabled,
          onlineOrderingEnabled,
          deliveryEnabled,
          pickupEnabled,
          minOrderAmount: minOrderAmount.trim() || "0",
          deliveryFee: deliveryFee.trim() || "0",
          freeDeliveryAbove: freeDeliveryAbove.trim() || null,
          serviceablePincodes: pincodesText,
          estimatedPrepMins: Number(estimatedPrepMins || 30),
          openingHoursJson: {
            open: openTime,
            close: closeTime,
            note: hoursNote.trim() || "Open daily",
          },
          logoUrl: logoUrl.trim() || null,
          bannerUrl: bannerUrl.trim() || null,
          description: description.trim() || null,
          themeAccentColor: themeAccentColor.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: StorefrontSettingsDto;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setErrorMessage(json.error?.message ?? "Failed to update storefront settings");
        return;
      }

      setSlug(json.data.slug);
      setPincodesText(json.data.serviceablePincodes.join(", "));
      setSavedOk(true);
      toast({
        title: "Online storefront saved",
        description: `Storefront URL /store/${json.data.slug} updated.`,
      });
    } catch {
      setErrorMessage("Network error while saving storefront settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-primary" aria-hidden="true" />
            <CardTitle className="text-navy">Online Grocery Storefront &amp; Delivery</CardTitle>
          </div>
          <Badge className="bg-primary text-primary-foreground">
            {storefrontEnabled ? "Storefront Live" : "Storefront Hidden"}
          </Badge>
        </div>
        <CardDescription>
          Configure your public URL (<span className="font-mono text-xs">/store/{slug}</span>),
          branding images, delivery charges, and serviceable pincodes.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage ? <ErrorBanner title="Storefront Error" message={errorMessage} /> : null}
          {savedOk ? (
            <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-navy">
              <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Storefront settings saved cleanly.</span>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="sf-slug" className="text-xs font-semibold text-navy">
                Storefront URL Slug *
              </label>
              <Input
                id="sf-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                required
                placeholder="shree-ganesh-kirana"
              />
              <p className="text-[11px] text-muted-foreground">Public link: /store/{slug}</p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sf-prep" className="text-xs font-semibold text-navy">
                Estimated Preparation Time (Minutes)
              </label>
              <Input
                id="sf-prep"
                type="number"
                min={5}
                max={480}
                value={estimatedPrepMins}
                onChange={(e) => setEstimatedPrepMins(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="sf-desc" className="text-xs font-semibold text-navy">
                Storefront Welcome Description
              </label>
              <Input
                id="sf-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={1000}
                placeholder="Fresh staples, dairy, pulses & daily essentials delivered in 30 mins."
              />
            </div>
          </div>

          <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={storefrontEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setStorefrontEnabled(checked);
                  if (!checked) setOnlineOrderingEnabled(false);
                }}
                className="h-4 w-4 accent-primary"
              />
              <span>Enable Public Storefront Page</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={onlineOrderingEnabled}
                disabled={!storefrontEnabled}
                onChange={(e) => setOnlineOrderingEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Accept Online Orders</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={deliveryEnabled}
                onChange={(e) => setDeliveryEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="inline-flex items-center gap-1">
                <Truck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Home Delivery Enabled
              </span>
            </label>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={pickupEnabled}
                onChange={(e) => setPickupEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Store Counter Pickup Enabled</span>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="sf-min-order" className="text-xs font-semibold text-navy">
                Minimum Order (₹)
              </label>
              <Input
                id="sf-min-order"
                type="number"
                step="0.01"
                min={0}
                value={minOrderAmount}
                onChange={(e) => setMinOrderAmount(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sf-del-fee" className="text-xs font-semibold text-navy">
                Delivery Fee (₹)
              </label>
              <Input
                id="sf-del-fee"
                type="number"
                step="0.01"
                min={0}
                value={deliveryFee}
                onChange={(e) => setDeliveryFee(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sf-free-above" className="text-xs font-semibold text-navy">
                Free Delivery Above (₹)
              </label>
              <Input
                id="sf-free-above"
                type="number"
                step="0.01"
                min={0}
                value={freeDeliveryAbove}
                onChange={(e) => setFreeDeliveryAbove(e.target.value)}
                placeholder="Optional (e.g. 500)"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="sf-pincodes" className="text-xs font-semibold text-navy">
                Serviceable Pincodes (comma-separated, leave blank for all local)
              </label>
              <Input
                id="sf-pincodes"
                value={pincodesText}
                onChange={(e) => setPincodesText(e.target.value)}
                placeholder="411001, 411004, 411038"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sf-accent" className="text-xs font-semibold text-navy">
                Accent Color (Hex)
              </label>
              <Input
                id="sf-accent"
                value={themeAccentColor}
                onChange={(e) => setThemeAccentColor(e.target.value)}
                placeholder="#16B8A6"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="sf-open" className="text-xs font-semibold text-navy">
                Opens At
              </label>
              <Input
                id="sf-open"
                value={openTime}
                onChange={(e) => setOpenTime(e.target.value)}
                placeholder="07:00"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sf-close" className="text-xs font-semibold text-navy">
                Closes At
              </label>
              <Input
                id="sf-close"
                value={closeTime}
                onChange={(e) => setCloseTime(e.target.value)}
                placeholder="22:00"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="sf-hours-note" className="text-xs font-semibold text-navy">
                Opening Days Note
              </label>
              <Input
                id="sf-hours-note"
                value={hoursNote}
                onChange={(e) => setHoursNote(e.target.value)}
                placeholder="Open daily"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="sf-logo" className="text-xs font-semibold text-navy">
                Shop Logo (PNG/JPEG/WebP, max 2 MB)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="sf-logo"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="/api/public/assets/... or https://..."
                  className="min-w-0 flex-1"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-muted/40">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    disabled={uploadingField !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      void handleBrandingUpload("logo", f);
                      e.target.value = "";
                    }}
                  />
                  {uploadingField === "logo" ? "Uploading..." : "Upload Logo"}
                </label>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sf-banner" className="text-xs font-semibold text-navy">
                Storefront Banner (PNG/JPEG/WebP, max 2 MB)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="sf-banner"
                  value={bannerUrl}
                  onChange={(e) => setBannerUrl(e.target.value)}
                  placeholder="/api/public/assets/... or https://..."
                  className="min-w-0 flex-1"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-muted/40">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    disabled={uploadingField !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      void handleBrandingUpload("banner", f);
                      e.target.value = "";
                    }}
                  />
                  {uploadingField === "banner" ? "Uploading..." : "Upload Banner"}
                </label>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving Storefront..." : "Save Storefront Settings"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
