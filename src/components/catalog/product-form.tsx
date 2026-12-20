"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Lock, Plus, ScanBarcode, Trash2, Wand2 } from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";
import { normalizeScannedBarcode } from "@/lib/barcode-scanner";
import {
  generateInternalBarcode,
  generateProductSku,
} from "@/modules/catalog/product-code-gen";
import type { CategoryDto } from "@/modules/catalog/category.service";
import type { ProductDto } from "@/modules/catalog/product.queries";
import { advanceWedgeScannerBuffer } from "@/modules/quick-entry/rush-helpers";

interface UnitOption {
  id: string;
  code: string;
  name: string;
  symbol: string;
  isDiscrete: boolean;
  measurementType?: "COUNT" | "MASS" | "VOLUME" | "OTHER";
}

interface AltUnitDraft {
  unitId: string;
  factorToBase: string;
  unitBarcode: string;
  unitMrp: string;
  unitSellingPrice: string;
}

interface ProductFormProps {
  categories: CategoryDto[];
  units: UnitOption[];
  canViewCost: boolean;
  initialProduct?: ProductDto;
  initialBarcode?: string;
}

export function ProductForm({
  categories,
  units,
  canViewCost,
  initialProduct,
  initialBarcode,
}: ProductFormProps) {
  const router = useRouter();
  const { t } = useLocale();
  const { toast } = useToast();

  const isEdit = Boolean(initialProduct);

  const defaultPcsUnit = units.find((u) => u.code === "pcs") ?? units[0];
  const initialPurchaseUnit = initialProduct?.units.find((u) => u.isDefaultPurchase);
  const initialSaleUnit = initialProduct?.units.find((u) => u.isDefaultSale);
  const initialAltUnits: AltUnitDraft[] =
    initialProduct?.units
      .filter((u) => !u.isBase && !u.isDefaultPurchase && !u.isDefaultSale)
      .map((u) => ({
        unitId: u.unitId,
        factorToBase: String(Number(u.factorToBase)),
        unitBarcode: u.unitBarcode ?? "",
        unitMrp: u.unitMrp ?? "",
        unitSellingPrice: u.unitSellingPrice ?? "",
      })) ?? [];

  const [name, setName] = React.useState(initialProduct?.name ?? "");
  const [brand, setBrand] = React.useState(initialProduct?.brand ?? "");
  const [searchAliases, setSearchAliases] = React.useState(initialProduct?.searchAliases ?? "");
  const [categoryId, setCategoryId] = React.useState(
    initialProduct?.category.id ?? categories[0]?.id ?? "",
  );
  const [sku, setSku] = React.useState(initialProduct?.sku ?? "");
  const [barcode, setBarcode] = React.useState(initialProduct?.barcode ?? initialBarcode ?? "");
  const [scannerTarget, setScannerTarget] = React.useState<
    { kind: "primary" } | { kind: "unit"; index: number } | null
  >(null);
  const [existingMatchProduct, setExistingMatchProduct] = React.useState<{
    id: string;
    name: string;
    sku: string;
  } | null>(null);
  const [hsnCode, setHsnCode] = React.useState(initialProduct?.hsnCode ?? "");
  const [taxMode, setTaxMode] = React.useState<"INCLUSIVE" | "EXCLUSIVE">(
    initialProduct?.taxMode ?? "INCLUSIVE",
  );
  const [gstRate, setGstRate] = React.useState(initialProduct?.gstRate ?? "0.00");

  const [baseUnitId, setBaseUnitId] = React.useState(
    initialProduct?.baseUnit.id ?? defaultPcsUnit?.id ?? "",
  );
  const [defaultPurchaseUnitId, setDefaultPurchaseUnitId] = React.useState(
    initialProduct?.defaultPurchaseUnit.id ?? defaultPcsUnit?.id ?? "",
  );
  const [purchaseToBaseFactor, setPurchaseToBaseFactor] = React.useState(
    initialPurchaseUnit ? String(Number(initialPurchaseUnit.factorToBase)) : "1",
  );
  const [defaultSaleUnitId, setDefaultSaleUnitId] = React.useState(
    initialProduct?.defaultSaleUnit.id ?? defaultPcsUnit?.id ?? "",
  );
  const [saleToBaseFactor, setSaleToBaseFactor] = React.useState(
    initialSaleUnit ? String(Number(initialSaleUnit.factorToBase)) : "1",
  );
  const [alternateUnits, setAlternateUnits] = React.useState<AltUnitDraft[]>(initialAltUnits);

  const [purchasePrice, setPurchasePrice] = React.useState(initialProduct?.purchasePrice ?? "0.00");
  const [mrp, setMrp] = React.useState(initialProduct?.mrp ?? "");
  const [sellingPrice, setSellingPrice] = React.useState(initialProduct?.sellingPrice ?? "");
  const [minStockLevel, setMinStockLevel] = React.useState(initialProduct?.minStockLevel ?? "5");
  const [measurementType, setMeasurementType] = React.useState<
    "COUNT" | "MASS" | "VOLUME" | "OTHER"
  >(initialProduct?.measurementType ?? "COUNT");
  const [isLoose, setIsLoose] = React.useState(initialProduct?.isLoose ?? false);
  const [allowMixedDomainConversion, setAllowMixedDomainConversion] = React.useState(
    initialProduct?.allowMixedDomainConversion ?? false,
  );
  const [trackBatches, setTrackBatches] = React.useState(initialProduct?.trackBatches ?? false);
  const [trackExpiry, setTrackExpiry] = React.useState(initialProduct?.trackExpiry ?? false);
  const [imageUrl, setImageUrl] = React.useState(initialProduct?.imageUrl ?? "");
  const [onlineVisible, setOnlineVisible] = React.useState(initialProduct?.onlineVisible ?? true);
  const [onlineDescription, setOnlineDescription] = React.useState(
    initialProduct?.onlineDescription ?? "",
  );
  const [maxOrderQty, setMaxOrderQty] = React.useState(initialProduct?.maxOrderQty ?? "");
  const [onlinePriceOverride, setOnlinePriceOverride] = React.useState(
    initialProduct?.onlinePriceOverride ?? "",
  );
  const [uploadingPhoto, setUploadingPhoto] = React.useState(false);
  const [isActive, setIsActive] = React.useState(initialProduct?.isActive ?? true);

  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const wedgeBufferRef = React.useRef<{ code: string; lastTime: number }>({
    code: "",
    lastTime: 0,
  });

  const [lookingUpBarcode, setLookingUpBarcode] = React.useState(false);
  const nameInputRef = React.useRef<HTMLInputElement | null>(null);
  const saveAndAddNextRef = React.useRef(false);

  const applyPrimaryBarcode = React.useCallback(
    async (rawCode: string) => {
      const code = normalizeScannedBarcode(rawCode);
      if (!code) return;
      setBarcode(code);
      setExistingMatchProduct(null);
      if (!isEdit && code.length >= 3) {
        setLookingUpBarcode(true);
        try {
          const res = await fetch(`/api/v1/products/lookup?q=${encodeURIComponent(code)}`, {
            cache: "no-store",
          });
          const json = await res.json();
          if (res.ok && json.ok && json.data?.exactMatch && json.data.items?.[0]) {
            const match = json.data.items[0] as { id: string; name: string; sku: string };
            setExistingMatchProduct(match);
            toast({
              title: "Barcode already in catalog",
              description: `${match.name} (${match.sku}) uses ${code}.`,
              variant: "destructive",
            });
            return;
          }

          // Not in store yet: auto-fill details from Kirana master catalog / Open Food Facts
          if (code.length >= 6) {
            const extRes = await fetch(
              `/api/v1/products/barcode-lookup?barcode=${encodeURIComponent(code)}`,
              { cache: "no-store" },
            );
            const extJson = (await extRes.json()) as {
              ok?: boolean;
              data?: {
                found?: boolean;
                match?: {
                  source: string;
                  name: string;
                  brand: string | null;
                  categoryHint: string | null;
                  hsnCode: string | null;
                  gstRate: number | null;
                  mrp: number | null;
                  imageUrl: string | null;
                } | null;
              };
            };
            const hit = extJson.data?.match;
            if (extRes.ok && extJson.ok && hit) {
              if (!name.trim()) setName(hit.name);
              if (!brand.trim() && hit.brand) setBrand(hit.brand);
              if (hit.hsnCode && !hsnCode.trim()) setHsnCode(hit.hsnCode);
              if (hit.gstRate !== null && gstRate === "0.00") {
                setGstRate(hit.gstRate.toFixed(2));
              }
              if (hit.mrp !== null && !mrp.trim()) setMrp(String(hit.mrp));
              if (hit.categoryHint) {
                const catMatch = categories.find(
                  (c) => c.name.toLowerCase() === hit.categoryHint!.toLowerCase(),
                );
                if (catMatch) setCategoryId(catMatch.id);
              }
              toast({
                title: "Product details auto-filled!",
                description: `${hit.name} (${hit.source === "open_food_facts" ? "Open Food Facts" : "KiranaOS Catalog"}). Enter selling price & save.`,
              });
              return;
            }
          }
        } catch {
          // ignore lookup failure
        } finally {
          setLookingUpBarcode(false);
        }
      }
      toast({ title: "Barcode captured", description: code });
    },
    [isEdit, toast, name, brand, hsnCode, gstRate, mrp, categories],
  );

  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (scannerTarget !== null) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      const step = advanceWedgeScannerBuffer({
        currentBuffer: wedgeBufferRef.current.code,
        lastKeyTimeMs: wedgeBufferRef.current.lastTime,
        nowMs: Date.now(),
        key: e.key,
        hasModifier: e.ctrlKey || e.altKey || e.metaKey,
      });
      wedgeBufferRef.current = { code: step.nextBuffer, lastTime: step.nextTimeMs };
      if (step.scannedCode) {
        e.preventDefault();
        void applyPrimaryBarcode(step.scannedCode);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [scannerTarget, applyPrimaryBarcode]);

  const baseUnit = units.find((u) => u.id === baseUnitId);
  const purchaseUnit = units.find((u) => u.id === defaultPurchaseUnitId);
  const saleUnit = units.find((u) => u.id === defaultSaleUnitId);

  function applyMeasurementPreset(preset: "COUNT_PCS" | "LOOSE_MASS" | "LOOSE_VOLUME") {
    if (initialProduct?.isBaseUnitLocked) return;
    const findUnit = (code: string) =>
      units.find((u) => u.code.toLowerCase() === code.toLowerCase());

    if (preset === "COUNT_PCS") {
      const pcs = findUnit("pcs") ?? units[0];
      if (!pcs) return;
      setBaseUnitId(pcs.id);
      setDefaultPurchaseUnitId(pcs.id);
      setPurchaseToBaseFactor("1");
      setDefaultSaleUnitId(pcs.id);
      setSaleToBaseFactor("1");
      setAlternateUnits([]);
      setMeasurementType("COUNT");
      setIsLoose(false);
      return;
    }

    if (preset === "LOOSE_MASS") {
      const gram = findUnit("g");
      const kg = findUnit("kg");
      if (!gram || !kg) return;
      setBaseUnitId(gram.id);
      setDefaultPurchaseUnitId(kg.id);
      setPurchaseToBaseFactor("1000");
      setDefaultSaleUnitId(kg.id);
      setSaleToBaseFactor("1000");
      setAlternateUnits([]);
      setMeasurementType("MASS");
      setIsLoose(true);
      if (minStockLevel === "5") setMinStockLevel("5000");
      return;
    }

    if (preset === "LOOSE_VOLUME") {
      const ml = findUnit("ml");
      const litre = findUnit("L");
      if (!ml || !litre) return;
      setBaseUnitId(ml.id);
      setDefaultPurchaseUnitId(litre.id);
      setPurchaseToBaseFactor("1000");
      setDefaultSaleUnitId(litre.id);
      setSaleToBaseFactor("1000");
      setAlternateUnits([]);
      setMeasurementType("VOLUME");
      setIsLoose(true);
      if (minStockLevel === "5") setMinStockLevel("5000");
    }
  }

  function addAlternateUnit() {
    const unused = units.find(
      (u) =>
        u.id !== baseUnitId &&
        u.id !== defaultPurchaseUnitId &&
        u.id !== defaultSaleUnitId &&
        !alternateUnits.some((a) => a.unitId === u.id),
    );
    if (!unused) return;
    setAlternateUnits((prev) => [
      ...prev,
      { unitId: unused.id, factorToBase: "1", unitBarcode: "", unitMrp: "", unitSellingPrice: "" },
    ]);
  }

  async function handleProductPhotoUpload(file: File | undefined) {
    if (!file) return;
    setUploadingPhoto(true);
    setErrorMessage(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("category", "products");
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
        toast({
          title: "Photo upload failed",
          description: json.error?.message ?? "Could not upload image",
          variant: "destructive",
        });
        return;
      }
      setImageUrl(json.data.url);
      toast({ title: "Product photo uploaded" });
    } catch {
      toast({
        title: "Photo upload failed",
        description: "Network error while uploading image",
        variant: "destructive",
      });
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    const payload = {
      name,
      brand,
      searchAliases,
      categoryId,
      sku,
      barcode,
      hsnCode,
      baseUnitId,
      defaultPurchaseUnitId,
      purchaseToBaseFactor: Number(purchaseToBaseFactor),
      defaultSaleUnitId,
      saleToBaseFactor: Number(saleToBaseFactor),
      ...(canViewCost ? { purchasePrice: Number(purchasePrice || 0) } : {}),
      mrp: Number(mrp),
      sellingPrice: Number(sellingPrice),
      taxMode,
      gstRate: Number(gstRate),
      minStockLevel: Number(minStockLevel),
      measurementType,
      isLoose,
      allowMixedDomainConversion,
      trackBatches,
      trackExpiry,
      imageUrl: imageUrl.trim() || null,
      onlineVisible,
      onlineDescription: onlineDescription.trim() || null,
      maxOrderQty: maxOrderQty.trim() ? Number(maxOrderQty) : null,
      onlinePriceOverride: onlinePriceOverride.trim() ? Number(onlinePriceOverride) : null,
      isActive,
      alternateUnits: alternateUnits.map((a) => ({
        unitId: a.unitId,
        factorToBase: Number(a.factorToBase),
        unitBarcode: a.unitBarcode || null,
        unitMrp: a.unitMrp ? Number(a.unitMrp) : null,
        unitSellingPrice: a.unitSellingPrice ? Number(a.unitSellingPrice) : null,
      })),
    };

    try {
      const url = isEdit ? `/api/v1/products/${initialProduct?.id}` : "/api/v1/products";
      const method = isEdit ? "PATCH" : "POST";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (!isEdit) {
        headers["Idempotency-Key"] = crypto.randomUUID();
      }

      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        setErrorMessage(json.error?.message ?? t.common.errorTitle);
        return;
      }

      toast({ title: isEdit ? "Product updated" : "Product created" });
      if (!isEdit && saveAndAddNextRef.current) {
        saveAndAddNextRef.current = false;
        setName("");
        setSku("");
        setBarcode("");
        setSearchAliases("");
        setSellingPrice("");
        setMrp("");
        setPurchasePrice("0");
        setImageUrl("");
        setOnlineDescription("");
        setExistingMatchProduct(null);
        router.refresh();
        window.setTimeout(() => nameInputRef.current?.focus(), 60);
        return;
      }
      router.push("/products");
      router.refresh();
    } catch {
      setErrorMessage(t.errors.INTERNAL_ERROR);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          href="/products"
          className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-navy hover:text-primary-hover"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t.catalog.productsTitle}</span>
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-navy">
          {isEdit ? t.catalog.editProduct : t.catalog.newProduct}
        </h1>
      </div>

      {categories.length === 0 ? (
        <div className="space-y-2">
          <ErrorBanner
            title="Category Required"
            message="Create at least one product category before adding products."
          />
          <Button asChild variant="outline" size="sm">
            <Link href="/products/categories">
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Create Category
            </Link>
          </Button>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-6">
        {errorMessage ? <ErrorBanner title={t.common.errorTitle} message={errorMessage} /> : null}

        {/* Section 1: Basic Info & Tax */}
        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-navy">1. {t.catalog.basicInfo}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="prod-name" className="text-xs font-semibold text-navy">
                Product Name *
              </label>
              <Input
                ref={nameInputRef}
                id="prod-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g., Toor Dal (Loose) or Parle-G Gold 100g"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-category" className="text-xs font-semibold text-navy">
                Category *
              </label>
              <select
                id="prod-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                required
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentName ? `${c.parentName} › ${c.name}` : c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-brand" className="text-xs font-semibold text-navy">
                Brand
              </label>
              <Input
                id="prod-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g., Tata Sampann"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-sku" className="text-xs font-semibold text-navy">
                SKU {isEdit ? "*" : "(auto if blank)"}
              </label>
              <div className="flex gap-2">
                <Input
                  id="prod-sku"
                  value={sku}
                  onChange={(e) => setSku(e.target.value.toUpperCase())}
                  required={isEdit}
                  placeholder={isEdit ? "DAL-TOOR-01" : "Leave blank to auto-generate"}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSku(generateProductSku(name))}
                  title="Auto-generate SKU"
                  className="shrink-0 text-navy"
                >
                  <Wand2 className="mr-1.5 h-4 w-4 text-[#16B8A6]" aria-hidden="true" />
                  Auto
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-barcode" className="text-xs font-semibold text-navy">
                Barcode {isEdit ? "(optional)" : "(auto if blank)"}
              </label>
              <div className="flex gap-2">
                <Input
                  id="prod-barcode"
                  value={barcode}
                  onChange={(e) => {
                    setBarcode(e.target.value);
                    setExistingMatchProduct(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyPrimaryBarcode(e.currentTarget.value);
                    }
                  }}
                  placeholder="Leave blank to auto-generate, or scan packet"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setBarcode(generateInternalBarcode());
                    setExistingMatchProduct(null);
                  }}
                  title="Auto-generate Store Barcode (EAN-13)"
                  className="shrink-0 text-navy"
                >
                  <Wand2 className="mr-1.5 h-4 w-4 text-[#16B8A6]" aria-hidden="true" />
                  Auto
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setScannerTarget({ kind: "primary" })}
                  title="Scan Barcode via Camera or USB Scanner"
                  className="shrink-0 border-[#16B8A6]/40 text-navy"
                >
                  <ScanBarcode className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                  Scan
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {lookingUpBarcode
                  ? "Looking up product details..."
                  : "Scan a packet barcode to auto-fill name & brand — or leave blank to auto-generate a store barcode."}
              </p>
              {existingMatchProduct ? (
                <p className="text-xs text-amber-700">
                  Already assigned to <strong>{existingMatchProduct.name}</strong> ({existingMatchProduct.sku}).{" "}
                  <Link href={`/products/${existingMatchProduct.id}`} className="font-semibold underline">
                    Open Existing Product
                  </Link>
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="prod-aliases" className="text-xs font-semibold text-navy">
                Search Aliases (Hindi / Marathi / local names)
              </label>
              <Input
                id="prod-aliases"
                value={searchAliases}
                onChange={(e) => setSearchAliases(e.target.value)}
                placeholder="e.g., arhar dal, tur dal, तूर डाळ"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prod-tax-mode" className="text-xs font-semibold text-navy">
                Tax Mode
              </label>
              <select
                id="prod-tax-mode"
                value={taxMode}
                onChange={(e) => setTaxMode(e.target.value as "INCLUSIVE" | "EXCLUSIVE")}
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="INCLUSIVE">MRP Inclusive of GST (Retail Default)</option>
                <option value="EXCLUSIVE">Exclusive of GST</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="prod-gst" className="text-xs font-semibold text-navy">
                  GST Rate (%)
                </label>
                <Input
                  id="prod-gst"
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  value={gstRate}
                  onChange={(e) => setGstRate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prod-hsn" className="text-xs font-semibold text-navy">
                  HSN Code
                </label>
                <Input
                  id="prod-hsn"
                  value={hsnCode}
                  onChange={(e) => setHsnCode(e.target.value)}
                  placeholder="0713"
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Units & Conversions */}
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base text-navy">2. {t.catalog.unitsTitle}</CardTitle>
            {initialProduct?.isBaseUnitLocked ? (
              <Badge variant="outline" className="gap-1">
                <Lock className="h-3 w-3" aria-hidden="true" /> Base unit locked
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Quick Measurement Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#16B8A6]/30 bg-[#F4F7FA] p-3">
              <div>
                <div className="text-xs font-semibold text-navy">Quick Setup (Kirana Units)</div>
                <p className="text-[11px] text-muted-foreground">
                  Loose weight/liquid stores integer grams/ml safely and prices per kg/L.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={measurementType === "COUNT" && !isLoose ? "default" : "outline"}
                  disabled={Boolean(initialProduct?.isBaseUnitLocked)}
                  onClick={() => applyMeasurementPreset("COUNT_PCS")}
                  className={
                    measurementType === "COUNT" && !isLoose ? "bg-[#172B4D] text-white" : ""
                  }
                >
                  Packed / Piece
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={measurementType === "MASS" && isLoose ? "default" : "outline"}
                  disabled={Boolean(initialProduct?.isBaseUnitLocked)}
                  onClick={() => applyMeasurementPreset("LOOSE_MASS")}
                  className={
                    measurementType === "MASS" && isLoose
                      ? "bg-[#16B8A6] text-white hover:bg-[#13a090]"
                      : ""
                  }
                >
                  Loose Weight (kg / g)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={measurementType === "VOLUME" && isLoose ? "default" : "outline"}
                  disabled={Boolean(initialProduct?.isBaseUnitLocked)}
                  onClick={() => applyMeasurementPreset("LOOSE_VOLUME")}
                  className={
                    measurementType === "VOLUME" && isLoose
                      ? "bg-[#16B8A6] text-white hover:bg-[#13a090]"
                      : ""
                  }
                >
                  Loose Oil / Liquid (L / ml)
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-navy">
              <label className="flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={isLoose}
                  onChange={(e) => setIsLoose(e.target.checked)}
                />
                Loose item (show in Smart Weigh &amp; Sell)
              </label>
              <label className="flex items-center gap-2 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allowMixedDomainConversion}
                  onChange={(e) => setAllowMixedDomainConversion(e.target.checked)}
                />
                Allow explicit Mass ↔ Volume conversion
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label htmlFor="base-unit" className="text-xs font-semibold text-navy">
                  Base Stock Unit *
                </label>
                <select
                  id="base-unit"
                  value={baseUnitId}
                  disabled={Boolean(initialProduct?.isBaseUnitLocked)}
                  onChange={(e) => {
                    const next = e.target.value;
                    setBaseUnitId(next);
                    if (defaultPurchaseUnitId === next) setPurchaseToBaseFactor("1");
                    if (defaultSaleUnitId === next) setSaleToBaseFactor("1");
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="purchase-unit" className="text-xs font-semibold text-navy">
                  Default Purchase Unit *
                </label>
                <select
                  id="purchase-unit"
                  value={defaultPurchaseUnitId}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDefaultPurchaseUnitId(next);
                    if (next === baseUnitId) setPurchaseToBaseFactor("1");
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="purchase-factor" className="text-xs font-semibold text-navy">
                  1 Purchase Unit = ? {baseUnit?.symbol ?? "base"}
                </label>
                <Input
                  id="purchase-factor"
                  type="number"
                  step="0.000001"
                  min={0.000001}
                  value={purchaseToBaseFactor}
                  disabled={defaultPurchaseUnitId === baseUnitId}
                  onChange={(e) => setPurchaseToBaseFactor(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sale-unit" className="text-xs font-semibold text-navy">
                  Default Sale Unit *
                </label>
                <select
                  id="sale-unit"
                  value={defaultSaleUnitId}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDefaultSaleUnitId(next);
                    if (next === baseUnitId) setSaleToBaseFactor("1");
                  }}
                  className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sale-factor" className="text-xs font-semibold text-navy">
                  1 Sale Unit = ? {baseUnit?.symbol ?? "base"}
                </label>
                <Input
                  id="sale-factor"
                  type="number"
                  step="0.000001"
                  min={0.000001}
                  value={saleToBaseFactor}
                  disabled={defaultSaleUnitId === baseUnitId}
                  onChange={(e) => setSaleToBaseFactor(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="rounded-md border border-primary/30 bg-accent px-3 py-2 text-xs text-navy">
              Buying <strong>1 {purchaseUnit?.symbol ?? "unit"}</strong> adds{" "}
              <strong>
                {purchaseToBaseFactor || "0"} {baseUnit?.symbol ?? "base"}
              </strong>{" "}
              to stock · Selling <strong>1 {saleUnit?.symbol ?? "unit"}</strong> deducts{" "}
              <strong>
                {saleToBaseFactor || "0"} {baseUnit?.symbol ?? "base"}
              </strong>
              .
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-navy">
                  Alternate Sale Units (Optional)
                </span>
                <Button type="button" variant="outline" size="sm" onClick={addAlternateUnit}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.catalog.addAltUnit}</span>
                </Button>
              </div>

              {alternateUnits.map((alt, idx) => (
                <div
                  key={`${alt.unitId}-${idx}`}
                  className="grid gap-2 rounded-md border border-border bg-background p-3 sm:grid-cols-5"
                >
                  <select
                    value={alt.unitId}
                    onChange={(e) => {
                      const next = [...alternateUnits];
                      const row = next[idx];
                      if (row) {
                        row.unitId = e.target.value;
                        setAlternateUnits(next);
                      }
                    }}
                    className="flex h-9 w-full rounded-md border border-input bg-card px-2 text-xs text-navy"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.symbol})
                      </option>
                    ))}
                  </select>
                  <Input
                    type="number"
                    step="0.000001"
                    min={0.000001}
                    placeholder="Factor"
                    value={alt.factorToBase}
                    onChange={(e) => {
                      const next = [...alternateUnits];
                      const row = next[idx];
                      if (row) {
                        row.factorToBase = e.target.value;
                        setAlternateUnits(next);
                      }
                    }}
                    className="h-9 text-xs"
                  />
                  <div className="flex gap-1">
                    <Input
                      placeholder="Pack Barcode"
                      value={alt.unitBarcode}
                      onChange={(e) => {
                        const next = [...alternateUnits];
                        const row = next[idx];
                        if (row) {
                          row.unitBarcode = e.target.value;
                          setAlternateUnits(next);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const clean = normalizeScannedBarcode(e.currentTarget.value);
                          if (clean) {
                            const next = [...alternateUnits];
                            const row = next[idx];
                            if (row) {
                              row.unitBarcode = clean;
                              setAlternateUnits(next);
                            }
                            toast({ title: "Pack barcode captured", description: clean });
                          }
                        }
                      }}
                      className="h-9 text-xs"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setScannerTarget({ kind: "unit", index: idx })}
                      title="Scan Pack Barcode"
                      className="h-9 px-2 text-[#16B8A6]"
                    >
                      <ScanBarcode className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    placeholder="Sell Price (₹)"
                    value={alt.unitSellingPrice}
                    onChange={(e) => {
                      const next = [...alternateUnits];
                      const row = next[idx];
                      if (row) {
                        row.unitSellingPrice = e.target.value;
                        setAlternateUnits(next);
                      }
                    }}
                    className="h-9 text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setAlternateUnits((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label="Remove alternate unit"
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Section 3: Pricing & Stock Alerts */}
        <Card className="border-border bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="text-base text-navy">3. {t.catalog.pricingTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-4">
              {canViewCost ? (
                <div className="space-y-1.5">
                  <label htmlFor="prod-buy" className="text-xs font-semibold text-navy">
                    Purchase Price / {purchaseUnit?.symbol ?? "unit"}
                  </label>
                  <Input
                    id="prod-buy"
                    type="number"
                    step="0.01"
                    min={0}
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                  />
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label htmlFor="prod-mrp" className="text-xs font-semibold text-navy">
                  MRP / {saleUnit?.symbol ?? "unit"} *
                </label>
                <Input
                  id="prod-mrp"
                  type="number"
                  step="0.01"
                  min={0}
                  value={mrp}
                  onChange={(e) => setMrp(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prod-sell" className="text-xs font-semibold text-navy">
                  Selling Price / {saleUnit?.symbol ?? "unit"} *
                </label>
                <Input
                  id="prod-sell"
                  type="number"
                  step="0.01"
                  min={0}
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="prod-min-stock" className="text-xs font-semibold text-navy">
                  Min Stock ({baseUnit?.symbol ?? "base"})
                </label>
                <Input
                  id="prod-min-stock"
                  type="number"
                  step="0.001"
                  min={0}
                  value={minStockLevel}
                  onChange={(e) => setMinStockLevel(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-6 pt-1 text-sm text-navy">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trackBatches}
                  onChange={(e) => setTrackBatches(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Track Batches</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trackExpiry}
                  onChange={(e) => setTrackExpiry(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Track Expiry Dates</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Active Product</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlineVisible}
                  onChange={(e) => setOnlineVisible(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                <span>Show on Online Store</span>
              </label>
            </div>

            <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-navy">
                Online Storefront Details (Optional)
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="prod-online-price" className="text-xs font-semibold text-navy">
                    Online Price Override / {saleUnit?.symbol ?? "unit"}
                  </label>
                  <Input
                    id="prod-online-price"
                    type="number"
                    step="0.01"
                    min={0}
                    value={onlinePriceOverride}
                    onChange={(e) => setOnlinePriceOverride(e.target.value)}
                    placeholder={`Leave blank to use ₹${sellingPrice || "0.00"}`}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="prod-max-qty" className="text-xs font-semibold text-navy">
                    Max Qty Per Online Order ({saleUnit?.symbol ?? "unit"})
                  </label>
                  <Input
                    id="prod-max-qty"
                    type="number"
                    step="0.001"
                    min={0.001}
                    value={maxOrderQty}
                    onChange={(e) => setMaxOrderQty(e.target.value)}
                    placeholder="No limit"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="prod-online-desc" className="text-xs font-semibold text-navy">
                    Customer Description
                  </label>
                  <Input
                    id="prod-online-desc"
                    value={onlineDescription}
                    onChange={(e) => setOnlineDescription(e.target.value)}
                    maxLength={1000}
                    placeholder="Fresh unpolished toor dal packed cleanly on order"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="prod-image-url" className="text-xs font-semibold text-navy">
                    Product Photo URL or Upload (PNG / JPEG / WebP, max 2 MB)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="prod-image-url"
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="/api/public/assets/... or https://..."
                      className="min-w-0 flex-1"
                    />
                    <label className="inline-flex cursor-pointer items-center rounded-md border border-input bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-muted/40">
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          void handleProductPhotoUpload(file);
                          e.target.value = "";
                        }}
                      />
                      {uploadingPhoto ? "Uploading..." : "Upload Photo"}
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button asChild variant="outline">
                <Link href="/products">Cancel</Link>
              </Button>
              {!isEdit ? (
                <Button
                  type="submit"
                  variant="outline"
                  disabled={submitting || categories.length === 0}
                  onClick={() => {
                    saveAndAddNextRef.current = true;
                  }}
                >
                  Save &amp; Add Next
                </Button>
              ) : null}
              <Button
                type="submit"
                disabled={submitting || categories.length === 0}
                onClick={() => {
                  saveAndAddNextRef.current = false;
                }}
              >
                {submitting ? t.catalog.savingProduct : t.catalog.saveProduct}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      <BarcodeScannerDialog
        open={scannerTarget !== null}
        onOpenChange={(open) => {
          if (!open) setScannerTarget(null);
        }}
        title="Scan Barcode for Product"
        onDetected={async (code) => {
          if (!scannerTarget) return;
          if (scannerTarget.kind === "unit") {
            const clean = normalizeScannedBarcode(code);
            const next = [...alternateUnits];
            const row = next[scannerTarget.index];
            if (row) {
              row.unitBarcode = clean;
              setAlternateUnits(next);
            }
            toast({ title: "Pack barcode captured", description: clean });
            return;
          }

          await applyPrimaryBarcode(code);
        }}
      />
    </div>
  );
}
