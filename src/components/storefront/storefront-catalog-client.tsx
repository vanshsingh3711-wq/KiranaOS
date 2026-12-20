"use client";

import * as React from "react";
import { Scale, Search, X } from "lucide-react";
import { RecommendationCarousel } from "@/components/storefront/recommendation-carousel";
import { StorefrontCartBar } from "@/components/storefront/storefront-cart-bar";
import { StorefrontProductCard } from "@/components/storefront/storefront-product-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trackProductSearched } from "@/lib/recommendation-tracker";
import type { StorefrontCartDto } from "@/modules/online-store/cart.service";
import type {
  PublicCategoryDto,
  PublicProductDto,
  PublicStoreDto,
} from "@/modules/online-store/storefront.queries";

interface StorefrontCatalogClientProps {
  store: PublicStoreDto;
  categories: PublicCategoryDto[];
  initialItems: PublicProductDto[];
  initialMeta: { page: number; pageSize: number; total: number; totalPages: number };
  initialCart?: StorefrontCartDto | null;
  initialQuery?: string;
  initialCategoryId?: string;
  mode?: "home" | "search";
  customerSignedIn?: boolean;
}

export function StorefrontCatalogClient({
  store,
  categories,
  initialItems,
  initialMeta,
  initialCart = null,
  initialQuery = "",
  initialCategoryId = "",
  mode = "home",
  customerSignedIn = false,
}: StorefrontCatalogClientProps) {
  const [searchText, setSearchText] = React.useState(initialQuery);
  const [categoryId, setCategoryId] = React.useState(initialCategoryId);
  const [looseOnly, setLooseOnly] = React.useState(false);
  const [inStockOnly, setInStockOnly] = React.useState(false);
  const [items, setItems] = React.useState<PublicProductDto[]>(initialItems);
  const [meta, setMeta] = React.useState(initialMeta);
  const [cart, setCart] = React.useState<StorefrontCartDto | null>(initialCart);
  const [loading, setLoading] = React.useState(false);

  const isFirstRender = React.useRef(true);

  const qtyByProduct = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart?.items ?? []) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + Number(line.unitQty));
    }
    return map;
  }, [cart]);

  const fetchProducts = React.useCallback(
    async (opts: {
      q: string;
      catId: string;
      loose: boolean;
      inStock: boolean;
      page: number;
    }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (opts.q.trim()) params.set("q", opts.q.trim());
        if (opts.catId) params.set("categoryId", opts.catId);
        if (opts.loose) params.set("looseOnly", "true");
        if (opts.inStock) params.set("inStockOnly", "true");
        params.set("page", String(opts.page));
        params.set("pageSize", "24");

        const res = await fetch(
          `/api/public/store/${encodeURIComponent(store.slug)}/products?${params.toString()}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as {
          ok: boolean;
          data?: { items: PublicProductDto[] };
          meta?: { page: number; pageSize: number; total: number; totalPages: number };
        };
        if (res.ok && json.ok && json.data) {
          setItems(json.data.items);
          if (json.meta) setMeta(json.meta);
        }
      } finally {
        setLoading(false);
      }
    },
    [store.slug],
  );

  React.useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      if (searchText.trim().length >= 2) {
        trackProductSearched(store.slug, searchText);
      }
      void fetchProducts({
        q: searchText,
        catId: categoryId,
        loose: looseOnly,
        inStock: inStockOnly,
        page: 1,
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchText, categoryId, looseOnly, inStockOnly, fetchProducts, store.slug]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-3 pb-24 pt-4 sm:px-6 sm:pt-6">
      {/* Search & Quick Filters */}
      <div className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search atta, dal, chawal, oil, milk, biscuits..."
            aria-label="Search store products"
            className="h-11 bg-white pl-9 pr-9 text-sm text-[#172B4D]"
          />
          {searchText ? (
            <button
              type="button"
              onClick={() => setSearchText("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-[#172B4D]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setCategoryId("")}
            className={`min-h-[36px] shrink-0 rounded-full border px-3.5 py-1 text-xs font-semibold transition-colors ${
              categoryId === ""
                ? "border-[#172B4D] bg-[#172B4D] text-white"
                : "border-border bg-white text-[#172B4D] hover:bg-muted/40"
            }`}
          >
            All Items
          </button>

          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryId(cat.id === categoryId ? "" : cat.id)}
              className={`min-h-[36px] shrink-0 rounded-full border px-3.5 py-1 text-xs font-semibold transition-colors ${
                categoryId === cat.id
                  ? "border-[#16B8A6] bg-[#16B8A6] text-white"
                  : "border-border bg-white text-[#172B4D] hover:bg-muted/40"
              }`}
            >
              {cat.name} ({cat.productCount})
            </button>
          ))}

          <button
            type="button"
            onClick={() => setLooseOnly((v) => !v)}
            className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              looseOnly
                ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                : "border-border bg-white text-muted-foreground hover:text-[#172B4D]"
            }`}
          >
            <Scale className="h-3.5 w-3.5" aria-hidden="true" />
            Loose / Open Weight
          </button>

          <button
            type="button"
            onClick={() => setInStockOnly((v) => !v)}
            className={`min-h-[36px] shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              inStockOnly
                ? "border-[#16B8A6] bg-[#16B8A6]/15 text-[#172B4D]"
                : "border-border bg-white text-muted-foreground hover:text-[#172B4D]"
            }`}
          >
            In Stock Only
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {loading
            ? "Updating products..."
            : `Showing ${items.length} of ${meta.total} product${meta.total === 1 ? "" : "s"}`}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-white px-4 py-12 text-center">
          <p className="text-sm font-semibold text-[#172B4D]">No products match your search</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Try searching another English/Hinglish keyword or clear your filters.
          </p>
          {(searchText || categoryId || looseOnly || inStockOnly) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={() => {
                setSearchText("");
                setCategoryId("");
                setLooseOnly(false);
                setInStockOnly(false);
              }}
            >
              Reset Filters
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {items.map((product) => (
            <StorefrontProductCard
              key={product.id}
              storeSlug={store.slug}
              product={product}
              onlineOrderingEnabled={store.onlineOrderingEnabled}
              cartLineQty={qtyByProduct.get(product.id) ?? 0}
              onCartChange={setCart}
            />
          ))}
        </div>
      )}

      {meta.totalPages > 1 ? (
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || meta.page <= 1}
            onClick={() =>
              void fetchProducts({
                q: searchText,
                catId: categoryId,
                loose: looseOnly,
                inStock: inStockOnly,
                page: meta.page - 1,
              })
            }
          >
            Previous
          </Button>
          <span className="text-xs font-medium text-[#172B4D]">
            Page {meta.page} of {meta.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || meta.page >= meta.totalPages}
            onClick={() =>
              void fetchProducts({
                q: searchText,
                catId: categoryId,
                loose: looseOnly,
                inStock: inStockOnly,
                page: meta.page + 1,
              })
            }
          >
            Next
          </Button>
        </div>
      ) : null}

      {mode === "home" && !searchText.trim() && !categoryId && !looseOnly && !inStockOnly ? (
        <div className="space-y-6 pt-1">
          {customerSignedIn ? (
            <RecommendationCarousel
              storeSlug={store.slug}
              type="BUY_AGAIN"
              titleOverride="Buy Again"
              subtitle="Quick reorder from your previous online orders"
              limit={8}
              onlineOrderingEnabled={store.onlineOrderingEnabled}
              qtyByProduct={qtyByProduct}
              onCartChange={setCart}
            />
          ) : null}

          <RecommendationCarousel
            storeSlug={store.slug}
            type="PERSONALIZED"
            titleOverride="Recommended For You"
            limit={8}
            onlineOrderingEnabled={store.onlineOrderingEnabled}
            qtyByProduct={qtyByProduct}
            onCartChange={setCart}
          />

          <RecommendationCarousel
            storeSlug={store.slug}
            type="POPULAR_IN_STORE"
            titleOverride="Popular in This Store"
            limit={8}
            onlineOrderingEnabled={store.onlineOrderingEnabled}
            qtyByProduct={qtyByProduct}
            onCartChange={setCart}
          />
        </div>
      ) : null}

      {mode === "search" || searchText.trim() || categoryId ? (
        <div className="pt-4">
          <RecommendationCarousel
            storeSlug={store.slug}
            type={searchText.trim() ? "POPULAR_IN_STORE" : "PERSONALIZED"}
            titleOverride="Related Products"
            subtitle={
              categoryId
                ? "More picks from this category"
                : "Popular essentials shoppers add alongside these items"
            }
            categoryId={categoryId || undefined}
            limit={8}
            onlineOrderingEnabled={store.onlineOrderingEnabled}
            qtyByProduct={qtyByProduct}
            onCartChange={setCart}
          />
        </div>
      ) : null}

      <StorefrontCartBar storeSlug={store.slug} initialCart={cart} />
    </div>
  );
}
