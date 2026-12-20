"use client";

import * as React from "react";
import Link from "next/link";
import { Barcode, FolderTree, Package, Plus, Search, Sparkles } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocale } from "@/i18n/locale-provider";
import type { CategoryDto } from "@/modules/catalog/category.service";
import type { ProductDto } from "@/modules/catalog/product.queries";

interface ProductsListProps {
  initialProducts: ProductDto[];
  initialMeta: { page: number; pageSize: number; total: number; totalPages: number };
  categories: CategoryDto[];
  canWrite: boolean;
  canViewCost: boolean;
}

export function ProductsList({
  initialProducts,
  initialMeta,
  categories,
  canWrite,
  canViewCost,
}: ProductsListProps) {
  const { t } = useLocale();

  const [products, setProducts] = React.useState<ProductDto[]>(initialProducts);
  const [meta, setMeta] = React.useState(initialMeta);
  const [search, setSearch] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [isActive, setIsActive] = React.useState<"true" | "false" | "all">("true");
  const [loading, setLoading] = React.useState(false);

  async function fetchProducts(nextPage = 1) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(nextPage),
        pageSize: String(meta.pageSize),
        isActive,
      });
      if (search.trim()) qs.set("search", search.trim());
      if (categoryId) qs.set("categoryId", categoryId);

      const res = await fetch(`/api/v1/products?${qs.toString()}`);
      const json = (await res.json()) as {
        ok: boolean;
        data?: ProductDto[];
        meta?: typeof meta;
      };
      if (res.ok && json.ok && json.data) {
        setProducts(json.data);
        if (json.meta) setMeta(json.meta);
      }
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    void fetchProducts(1);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">
            {t.catalog.productsTitle}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t.catalog.productsSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline">
            <Link href="/products/labels">
              <Barcode className="h-4 w-4 text-[#16B8A6]" aria-hidden="true" />
              <span>Print Labels</span>
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/products/categories">
              <FolderTree className="h-4 w-4" aria-hidden="true" />
              <span>{t.catalog.manageCategories}</span>
            </Link>
          </Button>
          {canWrite ? (
            <>
              <Button
                asChild
                variant="outline"
                className="border-[#16B8A6]/50 text-navy hover:bg-[#16B8A6]/10"
              >
                <Link href="/products/starter-pack">
                  <Sparkles className="h-4 w-4 text-[#16B8A6]" aria-hidden="true" />
                  <span>Starter Pack</span>
                </Link>
              </Button>
              <Button asChild>
                <Link href="/products/new">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{t.catalog.newProduct}</span>
                </Link>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <Card className="border-border bg-card shadow-xs">
        <CardContent className="pt-5">
          <form onSubmit={handleSearchSubmit} className="grid gap-3 md:grid-cols-4">
            <div className="relative md:col-span-2">
              <Search
                className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.catalog.searchPlaceholder}
                className="pl-9"
              />
            </div>

            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              aria-label="Filter by category"
              className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">{t.catalog.allCategories}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentName ? `${c.parentName} › ${c.name}` : c.name}
                </option>
              ))}
            </select>

            <div className="flex gap-2">
              <select
                value={isActive}
                onChange={(e) => setIsActive(e.target.value as "true" | "false" | "all")}
                aria-label="Filter by status"
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="true">{t.catalog.activeOnly}</option>
                <option value="false">{t.catalog.inactiveOnly}</option>
                <option value="all">{t.catalog.allStatus}</option>
              </select>
              <Button type="submit" variant="secondary" disabled={loading}>
                Go
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {products.length === 0 ? (
        <EmptyState
          title={t.catalog.emptyProductsTitle}
          description={t.catalog.emptyProductsDesc}
          icon={Package}
          action={
            canWrite ? (
              <Button asChild>
                <Link href="/products/new">{t.catalog.newProduct}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Mobile stacked cards */}
          <div className="space-y-3 md:hidden">
            {products.map((p) => (
              <Card key={p.id} className="border-border bg-card shadow-xs">
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-navy">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.sku} · {p.category.name}
                      </p>
                    </div>
                    <Badge variant={p.isActive ? "accent" : "outline"}>
                      {p.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>
                      Sell: <MoneyDisplay amount={p.sellingPrice} /> / {p.defaultSaleUnit.symbol}
                    </span>
                    <span className="text-xs text-muted-foreground">GST {p.gstRate}%</span>
                  </div>
                  {canWrite ? (
                    <div className="pt-1">
                      <Button asChild size="sm" variant="outline" className="w-full">
                        <Link href={`/products/${p.id}`}>Edit</Link>
                      </Button>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop table */}
          <Card className="hidden border-border bg-card shadow-xs md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-navy">Product</TableHead>
                    <TableHead className="text-navy">SKU / Barcode</TableHead>
                    <TableHead className="text-navy">Category</TableHead>
                    <TableHead className="text-navy">Units</TableHead>
                    {canViewCost ? <TableHead className="text-navy">Buy Ref</TableHead> : null}
                    <TableHead className="text-navy">MRP</TableHead>
                    <TableHead className="text-navy">Selling Price</TableHead>
                    <TableHead className="text-navy">GST</TableHead>
                    <TableHead className="text-navy">Status</TableHead>
                    {canWrite ? <TableHead className="text-right text-navy">Action</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <p className="font-semibold text-navy">{p.name}</p>
                        {p.brand ? (
                          <p className="text-xs text-muted-foreground">{p.brand}</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs">
                        <p className="font-mono text-navy">{p.sku}</p>
                        {p.barcode ? (
                          <p className="font-mono text-muted-foreground">{p.barcode}</p>
                        ) : null}
                      </TableCell>
                      <TableCell>{p.category.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        Base: {p.baseUnit.symbol} · Buy: {p.defaultPurchaseUnit.symbol} · Sell:{" "}
                        {p.defaultSaleUnit.symbol}
                      </TableCell>
                      {canViewCost ? (
                        <TableCell>
                          <MoneyDisplay amount={p.purchasePrice ?? "0.00"} />
                        </TableCell>
                      ) : null}
                      <TableCell>
                        <MoneyDisplay amount={p.mrp} />
                      </TableCell>
                      <TableCell className="font-semibold text-navy">
                        <MoneyDisplay amount={p.sellingPrice} />
                      </TableCell>
                      <TableCell className="text-xs">
                        {p.gstRate}% ({p.taxMode === "INCLUSIVE" ? "Incl" : "Excl"})
                      </TableCell>
                      <TableCell>
                        <Badge variant={p.isActive ? "accent" : "outline"}>
                          {p.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      {canWrite ? (
                        <TableCell className="text-right">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/products/${p.id}`}>Edit</Link>
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {meta.totalPages > 1 ? (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} items)
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={meta.page <= 1 || loading}
                  onClick={() => fetchProducts(meta.page - 1)}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={meta.page >= meta.totalPages || loading}
                  onClick={() => fetchProducts(meta.page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
