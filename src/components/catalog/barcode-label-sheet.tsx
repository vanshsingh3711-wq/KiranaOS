"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Barcode, Plus, Printer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { encodeCode128B } from "@/modules/printing/barcode-svg";

export interface LabelProductOption {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  mrp: string;
  sellingPrice: string;
  baseUnitSymbol: string;
}

interface LabelLine {
  productId: string;
  copies: number;
}

export function BarcodeLabelSheet({
  products,
  storeName,
  initialProductId,
}: {
  products: LabelProductOption[];
  storeName: string;
  initialProductId?: string;
}) {
  const defaultProduct =
    products.find((p) => p.id === initialProductId) ?? products[0] ?? null;

  const [lines, setLines] = React.useState<LabelLine[]>(
    defaultProduct ? [{ productId: defaultProduct.id, copies: 6 }] : [],
  );
  const [selectedId, setSelectedId] = React.useState<string>(defaultProduct?.id ?? "");
  const [copiesInput, setCopiesInput] = React.useState<string>("6");
  const [layoutMode, setLayoutMode] = React.useState<"a4_grid" | "thermal_38x25">("a4_grid");
  const [showMrp, setShowMrp] = React.useState(true);
  const [showStoreName, setShowStoreName] = React.useState(true);

  const productMap = React.useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const addLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    const count = Math.max(1, Math.min(120, Number(copiesInput) || 1));
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === selectedId);
      if (existing) {
        return prev.map((l) =>
          l.productId === selectedId ? { ...l, copies: Math.min(120, l.copies + count) } : l,
        );
      }
      return [...prev, { productId: selectedId, copies: count }];
    });
  };

  const stickers = React.useMemo(() => {
    const out: Array<{
      key: string;
      product: LabelProductOption;
      encoded: ReturnType<typeof encodeCode128B>;
    }> = [];
    for (const line of lines) {
      const product = productMap.get(line.productId);
      if (!product) continue;
      const code = product.barcode?.trim() || product.sku;
      const encoded = encodeCode128B(code);
      for (let i = 0; i < line.copies; i++) {
        out.push({ key: `${line.productId}-${i}`, product, encoded });
      }
    }
    return out;
  }, [lines, productMap]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <Link
            href="/products"
            className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Products
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-navy">
            <Barcode className="h-6 w-6 text-[#16B8A6]" />
            Barcode Sticker Labels (Code128)
          </h1>
          <p className="text-sm text-muted-foreground">
            Generate adhesive shelf/packet labels for optical scanners (38×25mm thermal roll or A4 24-up sheets).
          </p>
        </div>

        <Button
          type="button"
          onClick={() => window.print()}
          disabled={stickers.length === 0}
          className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
        >
          <Printer className="mr-1.5 h-4 w-4" />
          Print {stickers.length} Label(s)
        </Button>
      </div>

      <Card className="border-border bg-white print:hidden">
        <CardContent className="space-y-4 p-4">
          <form onSubmit={addLine} className="grid gap-3 md:grid-cols-12">
            <div className="md:col-span-6">
              <label className="mb-1 block text-xs font-medium text-navy">Product</label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-navy"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.barcode || p.sku}) — ₹{p.sellingPrice}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-navy">Copies</label>
              <Input
                type="number"
                min={1}
                max={120}
                value={copiesInput}
                onChange={(e) => setCopiesInput(e.target.value)}
                className="h-9"
              />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-navy">Paper Layout</label>
              <select
                value={layoutMode}
                onChange={(e) =>
                  setLayoutMode(e.target.value as "a4_grid" | "thermal_38x25")
                }
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-navy"
              >
                <option value="a4_grid">A4 Sticker Grid (3-col)</option>
                <option value="thermal_38x25">38×25mm Thermal Roll</option>
              </select>
            </div>
            <div className="flex items-end md:col-span-2">
              <Button type="submit" className="h-9 w-full bg-[#172B4D] text-white hover:bg-[#10203b]">
                <Plus className="mr-1 h-4 w-4" />
                Add Queue
              </Button>
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-4 border-t border-border pt-3 text-xs text-navy">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showStoreName}
                onChange={(e) => setShowStoreName(e.target.checked)}
              />
              Show Store Name
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showMrp}
                onChange={(e) => setShowMrp(e.target.checked)}
              />
              Show MRP
            </label>
            {lines.length > 0 ? (
              <div className="ml-auto flex flex-wrap gap-2">
                {lines.map((line) => {
                  const p = productMap.get(line.productId);
                  if (!p) return null;
                  return (
                    <span
                      key={line.productId}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F4F7FA] px-2.5 py-1 text-xs font-medium text-navy"
                    >
                      {p.name} × {line.copies}
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) => prev.filter((l) => l.productId !== line.productId))
                        }
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${p.name}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Printable Sticker Sheet */}
      <div
        className={
          layoutMode === "thermal_38x25"
            ? "mx-auto flex max-w-[160px] flex-col gap-3 print:max-w-none print:gap-2"
            : "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3 print:gap-2"
        }
      >
        {stickers.map(({ key, product, encoded }) => (
          <div
            key={key}
            className="break-inside-avoid rounded border border-dashed border-slate-300 bg-white p-3 text-center print:border-slate-400"
          >
            {showStoreName ? (
              <p className="truncate text-[10px] font-bold uppercase tracking-wider text-navy">
                {storeName}
              </p>
            ) : null}
            <p className="truncate text-xs font-semibold text-navy">{product.name}</p>
            <div className="mx-auto my-1.5 flex h-10 max-w-[180px] items-center justify-center">
              <svg
                viewBox={`0 0 ${encoded.totalModules} 44`}
                shapeRendering="crispEdges"
                className="h-full w-full"
                role="img"
                aria-label={`Barcode ${encoded.codeValue}`}
              >
                {encoded.bars.map((b, idx) => (
                  <rect key={idx} x={b.x} y={0} width={b.width} height={44} fill="#172B4D" />
                ))}
              </svg>
            </div>
            <p className="font-mono text-[10px] tracking-wider text-slate-600">
              {encoded.codeValue}
            </p>
            <div className="mt-1 flex items-center justify-center gap-2 text-xs">
              <span className="font-bold text-navy">
                ₹{product.sellingPrice}/{product.baseUnitSymbol}
              </span>
              {showMrp && Number(product.mrp) > Number(product.sellingPrice) ? (
                <span className="text-[10px] text-muted-foreground line-through">
                  MRP ₹{product.mrp}
                </span>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
