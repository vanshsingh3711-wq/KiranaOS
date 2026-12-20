"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, PackagePlus, Search, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { StarterPackRowDto } from "@/modules/catalog/starter-pack.service";

interface StarterPackClientProps {
  categories: string[];
  initialItems: StarterPackRowDto[];
}

export function StarterPackClient({ categories, initialItems }: StarterPackClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [items, setItems] = React.useState<StarterPackRowDto[]>(initialItems);
  const [selectedCategory, setSelectedCategory] = React.useState<string>("ALL");
  const [search, setSearch] = React.useState("");
  const [selectedCodes, setSelectedCodes] = React.useState<Set<string>>(() => {
    const set = new Set<string>();
    for (const item of initialItems) {
      if (!item.alreadyExists) set.add(item.code);
    }
    return set;
  });
  const [priceEdits, setPriceEdits] = React.useState<Record<string, string>>({});
  const [stockEdits, setStockEdits] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);

  const visibleItems = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== "ALL" && item.categoryName !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.brand ?? "").toLowerCase().includes(q) ||
        item.searchAliases.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q)
      );
    });
  }, [items, selectedCategory, search]);

  const availableVisible = visibleItems.filter((i) => !i.alreadyExists);

  function toggleOne(code: string) {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      for (const item of availableVisible) next.add(item.code);
      return next;
    });
  }

  function clearVisible() {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      for (const item of visibleItems) next.delete(item.code);
      return next;
    });
  }

  async function handleImport() {
    const toImport = items.filter((i) => !i.alreadyExists && selectedCodes.has(i.code));
    if (toImport.length === 0) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/products/starter-pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: toImport.map((item) => ({
            code: item.code,
            sellingPrice:
              priceEdits[item.code] !== undefined && priceEdits[item.code] !== ""
                ? Number(priceEdits[item.code])
                : item.sellingPrice,
            openingStockQty:
              stockEdits[item.code] !== undefined && stockEdits[item.code] !== ""
                ? Number(stockEdits[item.code])
                : 0,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Could not add starter items",
          description: json?.error?.message ?? "Please try again.",
          variant: "destructive",
        });
        return;
      }

      const { addedCount, skippedCount, failedCount } = json.data as {
        addedCount: number;
        skippedCount: number;
        failedCount: number;
      };

      const addedCodes = new Set(toImport.map((i) => i.code));
      setItems((prev) =>
        prev.map((i) => (addedCodes.has(i.code) ? { ...i, alreadyExists: true } : i)),
      );
      setSelectedCodes(new Set());

      toast({
        title: `Added ${addedCount} product${addedCount === 1 ? "" : "s"}`,
        description:
          skippedCount > 0 || failedCount > 0
            ? `${skippedCount} skipped (already added)${failedCount ? `, ${failedCount} failed` : ""}.`
            : "Categories, units, and unique store barcodes are ready to bill!",
      });

      if (addedCount > 0 && failedCount === 0) {
        router.push("/products");
        router.refresh();
      }
    } catch {
      toast({
        title: "Network error",
        description: "Could not reach server. Please retry.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const selectedCount = items.filter((i) => !i.alreadyExists && selectedCodes.has(i.code)).length;
  const remainingCount = items.filter((i) => !i.alreadyExists).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/products"
            className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-navy hover:text-[#16B8A6]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Items</span>
          </Link>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#16B8A6]" aria-hidden="true" />
            <h1 className="text-xl font-bold text-navy sm:text-2xl">
              Indian Kirana Starter Pack
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            Add everyday kirana items in one click — categories, Hindi/Marathi aliases, HSN, GST,
            units &amp; unique store barcodes are set up automatically.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => void handleImport()}
          disabled={submitting || selectedCount === 0}
          className="gap-2 bg-[#16B8A6] text-white hover:bg-[#139c8d]"
        >
          <PackagePlus className="h-4 w-4" aria-hidden="true" />
          {submitting ? "Adding Items..." : `Add Selected (${selectedCount})`}
        </Button>
      </div>

      {/* Filters */}
      <Card className="border-border bg-card shadow-xs">
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search dal, chawal, milk, sabun, parle..."
                className="pl-9"
              />
            </div>
            <Button type="button" variant="outline" size="sm" onClick={selectAllVisible}>
              Select All ({availableVisible.length})
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={clearVisible}>
              Clear
            </Button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory("ALL")}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${
                selectedCategory === "ALL"
                  ? "border-[#172B4D] bg-[#172B4D] text-white"
                  : "border-border bg-white text-navy hover:bg-muted/40"
              }`}
            >
              All ({remainingCount} new)
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${
                  selectedCategory === cat
                    ? "border-[#16B8A6] bg-[#16B8A6] text-white"
                    : "border-border bg-white text-navy hover:bg-muted/40"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Catalog Grid */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {visibleItems.map((item) => {
          const checked = !item.alreadyExists && selectedCodes.has(item.code);
          const unitLabel =
            item.unitPreset === "LOOSE_MASS"
              ? "kg"
              : item.unitPreset === "LOOSE_VOLUME"
                ? "L"
                : "pcs";

          return (
            <div
              key={item.code}
              className={`rounded-xl border p-3.5 transition-colors ${
                item.alreadyExists
                  ? "border-emerald-200 bg-emerald-50/40"
                  : checked
                    ? "border-[#16B8A6] bg-[#16B8A6]/5"
                    : "border-border bg-white"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    disabled={item.alreadyExists}
                    checked={item.alreadyExists || checked}
                    onChange={() => toggleOne(item.code)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#16B8A6]"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-navy">{item.name}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span>{item.categoryName}</span>
                      <span>·</span>
                      <span>
                        {item.unitPreset === "COUNT_PCS" ? "Packet/Piece" : `Loose / ${unitLabel}`}
                      </span>
                      <span>·</span>
                      <span>GST {item.gstRate}%</span>
                    </div>
                  </div>
                </label>

                {item.alreadyExists ? (
                  <Badge
                    variant="outline"
                    className="shrink-0 gap-1 border-emerald-300 bg-emerald-50 text-[10px] text-emerald-800"
                  >
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    Added
                  </Badge>
                ) : null}
              </div>

              {!item.alreadyExists ? (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[11px] font-medium text-muted-foreground">
                    <span>Sale Price (₹/{unitLabel})</span>
                    <Input
                      type="number"
                      min="0"
                      step="0.5"
                      className="h-8 bg-white text-xs font-semibold text-navy"
                      value={priceEdits[item.code] ?? String(item.sellingPrice)}
                      onChange={(e) =>
                        setPriceEdits((prev) => ({ ...prev, [item.code]: e.target.value }))
                      }
                    />
                  </label>
                  <label className="space-y-1 text-[11px] font-medium text-muted-foreground">
                    <span>Opening Stock ({unitLabel})</span>
                    <Input
                      type="number"
                      min="0"
                      step={item.unitPreset === "COUNT_PCS" ? "1" : "0.5"}
                      placeholder="0 (optional)"
                      className="h-8 bg-white text-xs text-navy"
                      value={stockEdits[item.code] ?? ""}
                      onChange={(e) =>
                        setStockEdits((prev) => ({ ...prev, [item.code]: e.target.value }))
                      }
                    />
                  </label>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Sticky mobile / desktop action bar */}
      {selectedCount > 0 ? (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[#172B4D]/15 bg-[#172B4D] px-5 py-2.5 text-white shadow-lg">
          <span className="text-xs font-semibold sm:text-sm">
            {selectedCount} item{selectedCount === 1 ? "" : "s"} selected
          </span>
          <Button
            type="button"
            size="sm"
            disabled={submitting}
            onClick={() => void handleImport()}
            className="rounded-full bg-[#16B8A6] text-xs font-bold text-white hover:bg-[#139c8d]"
          >
            {submitting ? "Adding..." : "Add to My Shop"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
