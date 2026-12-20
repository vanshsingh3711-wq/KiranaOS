"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Package, Scale, ShoppingBag } from "lucide-react";
import { RecommendationCarousel } from "@/components/storefront/recommendation-carousel";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { trackCartMutationEvent, trackProductViewed } from "@/lib/recommendation-tracker";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type { PublicProductDto, PublicStoreDto } from "@/modules/online-store/storefront.queries";

export function StorefrontProductDetail({
  store,
  product,
}: {
  store: PublicStoreDto;
  product: PublicProductDto;
}) {
  const { toast } = useToast();
  const defaultUnitIdx = Math.max(
    0,
    product.units.findIndex((u) => u.isDefaultSale),
  );
  const [selectedUnitIdx, setSelectedUnitIdx] = React.useState(defaultUnitIdx);
  const [selectedLooseIdx, setSelectedLooseIdx] = React.useState<number>(
    product.loosePresets.length > 0 ? 0 : -1,
  );
  const [packQty, setPackQty] = React.useState("1");
  const [adding, setAdding] = React.useState(false);

  const activeUnit = product.units[selectedUnitIdx] ?? {
    unitId: product.defaultSaleUnit.id,
    code: product.defaultSaleUnit.code,
    name: product.defaultSaleUnit.name,
    symbol: product.defaultSaleUnit.symbol,
    factorToBase: "1.000000",
    isDefaultSale: true,
    sellingPrice: product.sellingPrice,
    mrp: product.mrp,
  };

  const activePreset =
    product.isLoose && selectedLooseIdx >= 0
      ? product.loosePresets[selectedLooseIdx]
      : undefined;

  const qtyNumber = Math.max(0.001, Number(packQty) || 1);
  const computedTotal = activePreset
    ? activePreset.price
    : (Number(activeUnit.sellingPrice) * qtyNumber).toFixed(2);

  const outOfStock = product.stockStatus === "OUT_OF_STOCK";

  React.useEffect(() => {
    trackProductViewed(store.slug, product.id);
  }, [store.slug, product.id]);

  async function handleAddToCart() {
    setAdding(true);
    try {
      const unitId = activePreset ? activePreset.unitId : activeUnit.unitId;
      const unitQty = activePreset ? activePreset.unitQty : qtyNumber.toFixed(3).replace(/\.000$/, "");

      const res = await fetch(`/api/public/store/${encodeURIComponent(store.slug)}/cart/items`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id,
          unitId,
          unitQty,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: StorefrontCartDto;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        toast({
          title: "Could not add to cart",
          description: json.error?.message ?? "Check available stock or limit",
          variant: "destructive",
        });
        return;
      }
      dispatchStorefrontCartUpdate(json.data);
      trackCartMutationEvent(store.slug, {
        eventType: "ADDED_TO_CART",
        productId: product.id,
        quantity: Number(unitQty) || 1,
        unitPrice: Number(activePreset ? activePreset.price : activeUnit.sellingPrice) || 0,
      });
      toast({
        title: "Added to cart",
        description: `${product.name} (${activePreset ? activePreset.label : `${unitQty} ${activeUnit.symbol}`})`,
      });
    } catch {
      toast({
        title: "Network error",
        description: "Could not reach storefront server",
        variant: "destructive",
      });
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-3 pb-24 pt-4 sm:px-6 sm:pt-6">
      <Link
        href={`/store/${store.slug}`}
        className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-[#172B4D] hover:text-[#16B8A6]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to {store.name}
      </Link>

      <div className="grid gap-6 rounded-xl border border-border bg-white p-4 shadow-2xs sm:grid-cols-2 sm:p-6">
        <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-[#F4F7FA]">
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={product.imageUrl}
              alt={product.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-[#172B4D]/35">
              {product.isLoose ? (
                <Scale className="h-12 w-12" aria-hidden="true" />
              ) : (
                <Package className="h-12 w-12" aria-hidden="true" />
              )}
              <span className="text-xs font-semibold uppercase tracking-wide">
                {product.category.name}
              </span>
            </div>
          )}
          {product.discountPct > 0 ? (
            <span className="absolute left-3 top-3 rounded-md bg-[#16B8A6] px-2 py-1 text-xs font-bold text-white">
              {product.discountPct}% OFF
            </span>
          ) : null}
        </div>

        <div className="flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="bg-[#F4F7FA] text-[#172B4D]">
                {product.category.name}
              </Badge>
              {product.brand ? (
                <Badge variant="outline" className="text-muted-foreground">
                  {product.brand}
                </Badge>
              ) : null}
              <Badge
                variant="outline"
                className={
                  outOfStock
                    ? "border-red-200 bg-red-50 text-red-700"
                    : product.stockStatus === "LOW_STOCK"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }
              >
                {outOfStock
                  ? "Out of Stock"
                  : `Available: ${product.availableSaleQty} ${product.defaultSaleUnit.symbol}`}
              </Badge>
            </div>

            <h1 className="text-xl font-bold text-[#172B4D] sm:text-2xl">{product.name}</h1>

            {product.onlineDescription ? (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {product.onlineDescription}
              </p>
            ) : null}

            <div className="flex items-baseline gap-2.5 pt-1">
              <span className="text-2xl font-extrabold text-[#172B4D]">
                ₹{activePreset ? activePreset.price : activeUnit.sellingPrice}
              </span>
              {!activePreset && Number(activeUnit.mrp) > Number(activeUnit.sellingPrice) ? (
                <span className="text-sm text-muted-foreground line-through">
                  ₹{activeUnit.mrp}
                </span>
              ) : null}
              <span className="text-xs text-muted-foreground">
                / {activePreset ? activePreset.label : activeUnit.symbol}
              </span>
            </div>

            <p className="text-[11px] text-muted-foreground">
              {Number(product.gstRate) > 0
                ? `${product.taxMode === "INCLUSIVE" ? "Inclusive of" : "Plus"} ${product.gstRate}% GST`
                : "Zero GST item"}
              {product.maxOrderQty
                ? ` · Max ${product.maxOrderQty} ${product.defaultSaleUnit.symbol} per order`
                : ""}
            </p>

            {product.isLoose && product.loosePresets.length > 0 ? (
              <div className="space-y-2 pt-2">
                <div className="text-xs font-semibold text-[#172B4D]">
                  Select Loose Weight / Volume
                </div>
                <div className="flex flex-wrap gap-2">
                  {product.loosePresets.map((preset, idx) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setSelectedLooseIdx(idx)}
                      className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        selectedLooseIdx === idx
                          ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                          : "border-border bg-[#F4F7FA] text-muted-foreground hover:text-[#172B4D]"
                      }`}
                    >
                      {preset.label} · ₹{preset.price}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSelectedLooseIdx(-1)}
                    className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      selectedLooseIdx === -1
                        ? "border-[#172B4D] bg-[#172B4D] text-white"
                        : "border-border bg-[#F4F7FA] text-muted-foreground hover:text-[#172B4D]"
                    }`}
                  >
                    Custom Unit Qty
                  </button>
                </div>
              </div>
            ) : null}

            {(!product.isLoose || selectedLooseIdx === -1) && product.units.length > 0 ? (
              <div className="space-y-2 pt-2">
                <div className="text-xs font-semibold text-[#172B4D]">Pack / Unit Size</div>
                <div className="flex flex-wrap gap-2">
                  {product.units.map((u, idx) => (
                    <button
                      key={u.unitId}
                      type="button"
                      onClick={() => {
                        setSelectedUnitIdx(idx);
                        setSelectedLooseIdx(-1);
                      }}
                      className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                        idx === selectedUnitIdx
                          ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                          : "border-border bg-[#F4F7FA] text-muted-foreground hover:text-[#172B4D]"
                      }`}
                    >
                      {u.name} ({u.symbol}) · ₹{u.sellingPrice}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <label htmlFor="detail-qty" className="text-xs font-semibold text-[#172B4D]">
                    Qty ({activeUnit.symbol}):
                  </label>
                  <Input
                    id="detail-qty"
                    type="number"
                    min={0.1}
                    step={product.isLoose ? "0.1" : "1"}
                    value={packQty}
                    onChange={(e) => setPackQty(e.target.value)}
                    className="h-9 w-24 text-sm font-semibold text-[#172B4D]"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-3 rounded-lg border border-border bg-[#F4F7FA] p-3.5 text-xs text-[#172B4D]">
            <div className="flex items-center justify-between font-bold">
              <span>Line Total</span>
              <span className="text-base text-[#172B4D]">₹{computedTotal}</span>
            </div>
            <div className="flex items-start gap-1.5 text-muted-foreground">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16B8A6]" aria-hidden="true" />
              <span>Prices and live stock come straight from {store.name}&apos;s KiranaOS counter.</span>
            </div>

            {store.onlineOrderingEnabled && !outOfStock ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={adding || (activePreset ? !activePreset.inStock : false)}
                  onClick={() => void handleAddToCart()}
                  className="min-h-[44px] flex-1 gap-2 bg-[#16B8A6] text-white hover:bg-[#139f8f]"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  {adding ? "Adding..." : `Add to Cart · ₹${computedTotal}`}
                </Button>
                <Button asChild variant="outline" className="min-h-[44px]">
                  <Link href={`/store/${store.slug}/cart`}>View Cart</Link>
                </Button>
              </div>
            ) : (
              <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {outOfStock ? "Currently out of stock" : "Online ordering is currently paused"}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-6 pt-2">
        <RecommendationCarousel
          storeSlug={store.slug}
          type="SIMILAR_PRODUCTS"
          titleOverride="Similar Products"
          subtitle="Comparable brands and pack sizes"
          productId={product.id}
          limit={8}
          onlineOrderingEnabled={store.onlineOrderingEnabled}
        />

        <RecommendationCarousel
          storeSlug={store.slug}
          type="FREQUENTLY_BOUGHT_TOGETHER"
          titleOverride="Frequently Bought Together"
          subtitle="Items shoppers commonly pair with this product"
          productId={product.id}
          limit={8}
          onlineOrderingEnabled={store.onlineOrderingEnabled}
        />
      </div>
    </div>
  );
}
