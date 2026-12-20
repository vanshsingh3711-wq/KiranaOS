"use client";

import * as React from "react";
import Link from "next/link";
import { Minus, Package, Plus, Scale } from "lucide-react";
import { dispatchStorefrontCartUpdate } from "@/components/storefront/storefront-cart-bar";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type { PublicProductDto } from "@/modules/online-store/storefront.queries";

export function StorefrontProductCard({
  storeSlug,
  product,
  onlineOrderingEnabled = true,
  cartLineQty,
  onCartChange,
  reasonLabel,
  onProductClick,
  onCartMutated,
}: {
  storeSlug: string;
  product: PublicProductDto;
  onlineOrderingEnabled?: boolean;
  cartLineQty?: number;
  onCartChange?: (cart: StorefrontCartDto) => void;
  reasonLabel?: string;
  onProductClick?: () => void;
  onCartMutated?: (
    action: "ADDED_TO_CART" | "REMOVED_FROM_CART",
    quantity: number,
    unitPrice: number,
  ) => void;
}) {
  const { toast } = useToast();
  const [selectedPresetIdx, setSelectedPresetIdx] = React.useState(0);
  const [updating, setUpdating] = React.useState(false);

  const activePreset = product.isLoose ? product.loosePresets[selectedPresetIdx] : undefined;
  const displayPrice = activePreset ? activePreset.price : product.sellingPrice;
  const displayUnitLabel = activePreset
    ? activePreset.label
    : product.defaultSaleUnit.symbol;
  const outOfStock = product.stockStatus === "OUT_OF_STOCK";

  async function updateCartQty(unitId: string, nextQty: number) {
    setUpdating(true);
    try {
      const res = await fetch(`/api/public/store/${encodeURIComponent(storeSlug)}/cart/items`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id,
          unitId,
          unitQty: nextQty <= 0 ? "0" : nextQty.toFixed(3).replace(/\.000$/, ""),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: StorefrontCartDto;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        toast({
          title: "Could not update cart",
          description: json.error?.message ?? "Please try again",
          variant: "destructive",
        });
        return;
      }
      dispatchStorefrontCartUpdate(json.data);
      onCartChange?.(json.data);
      const prevQty = cartLineQty ?? 0;
      const numericPrice = Number(displayPrice) || 0;
      if (nextQty > prevQty) {
        onCartMutated?.("ADDED_TO_CART", nextQty - prevQty, numericPrice);
      } else if (nextQty < prevQty) {
        onCartMutated?.("REMOVED_FROM_CART", prevQty - nextQty, numericPrice);
      }
    } catch {
      toast({
        title: "Network error",
        description: "Could not update cart",
        variant: "destructive",
      });
    } finally {
      setUpdating(false);
    }
  }

  const targetUnitId = activePreset ? activePreset.unitId : product.defaultSaleUnit.id;
  const stepQty = activePreset ? Number(activePreset.unitQty) : 1;

  return (
    <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-border bg-white shadow-2xs transition-shadow hover:shadow-sm">
      <Link
        href={`/store/${storeSlug}/products/${product.id}`}
        onClick={onProductClick}
        className="group block focus:outline-none"
      >
        <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[#F4F7FA]">
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={product.imageUrl}
              alt={product.name}
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-[#172B4D]/35">
              {product.isLoose ? (
                <Scale className="h-8 w-8" aria-hidden="true" />
              ) : (
                <Package className="h-8 w-8" aria-hidden="true" />
              )}
              <span className="text-[10px] font-medium uppercase tracking-wider">
                {product.category.name}
              </span>
            </div>
          )}

          {product.discountPct > 0 ? (
            <span className="absolute left-2 top-2 rounded-md bg-[#16B8A6] px-1.5 py-0.5 text-[10px] font-bold text-white shadow-2xs">
              {product.discountPct}% OFF
            </span>
          ) : null}

          {product.isLoose ? (
            <span className="absolute bottom-2 left-2 rounded bg-[#172B4D]/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
              Loose Weight
            </span>
          ) : null}
        </div>

        <div className="p-3 pb-2">
          <div className="flex items-center justify-between gap-1">
            <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {product.brand || product.category.name}
            </span>
            <Badge
              variant="outline"
              className={`px-1.5 py-0 text-[10px] ${
                outOfStock
                  ? "border-red-200 bg-red-50 text-red-700"
                  : product.stockStatus === "LOW_STOCK"
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              {outOfStock
                ? "Out of Stock"
                : product.stockStatus === "LOW_STOCK"
                  ? "Low Stock"
                  : "In Stock"}
            </Badge>
          </div>

          <h3 className="mt-1 line-clamp-2 min-h-[2.25rem] text-xs font-bold leading-snug text-[#172B4D] sm:text-sm">
            {product.name}
          </h3>
          {reasonLabel ? (
            <p className="mt-1 truncate text-[10px] font-medium text-[#16B8A6]">{reasonLabel}</p>
          ) : null}
        </div>
      </Link>

      <div className="space-y-2 px-3 pb-3">
        {product.isLoose && product.loosePresets.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {product.loosePresets.map((preset, idx) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setSelectedPresetIdx(idx)}
                className={`min-h-[28px] rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  idx === selectedPresetIdx
                    ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                    : "border-border bg-[#F4F7FA] text-muted-foreground hover:text-[#172B4D]"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex items-end justify-between gap-2 pt-0.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-extrabold text-[#172B4D] sm:text-base">
                ₹{displayPrice}
              </span>
              {!activePreset && Number(product.mrp) > Number(product.sellingPrice) ? (
                <span className="text-[11px] text-muted-foreground line-through">
                  ₹{product.mrp}
                </span>
              ) : null}
            </div>
            <div className="text-[11px] text-muted-foreground">per {displayUnitLabel}</div>
          </div>

          {!onlineOrderingEnabled || outOfStock ? (
            <Link
              href={`/store/${storeSlug}/products/${product.id}`}
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-border bg-[#F4F7FA] px-3 py-1.5 text-xs font-semibold text-[#172B4D]"
            >
              Details
            </Link>
          ) : cartLineQty && cartLineQty > 0 && !product.isLoose ? (
            <div className="inline-flex min-h-[36px] shrink-0 items-center rounded-lg bg-[#16B8A6] text-white">
              <button
                type="button"
                disabled={updating}
                aria-label={`Decrease ${product.name}`}
                onClick={() => void updateCartQty(targetUnitId, Math.max(0, cartLineQty - 1))}
                className="flex h-9 w-8 items-center justify-center hover:bg-black/10 disabled:opacity-50"
              >
                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="min-w-[1.5rem] text-center text-xs font-bold">{cartLineQty}</span>
              <button
                type="button"
                disabled={updating}
                aria-label={`Increase ${product.name}`}
                onClick={() => void updateCartQty(targetUnitId, cartLineQty + 1)}
                className="flex h-9 w-8 items-center justify-center hover:bg-black/10 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={updating || (activePreset ? !activePreset.inStock : false)}
              onClick={() =>
                void updateCartQty(
                  targetUnitId,
                  product.isLoose ? stepQty : (cartLineQty ?? 0) + stepQty,
                )
              }
              className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 rounded-lg bg-[#16B8A6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#139f8f] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{updating ? "..." : "Add"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
