"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Save, ScanBarcode } from "lucide-react";
import { BarcodeScannerDialog } from "@/components/shared/barcode-scanner-dialog";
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
import { useToast } from "@/hooks/use-toast";
import { useLocale } from "@/i18n/locale-provider";

interface CountItemView {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  baseUnitSymbol: string;
  systemQtySnapshot: string;
  liveOnHandQty: string;
  countedQty: string | null;
  varianceQty: string | null;
  notes: string | null;
}

interface StockCountDetailProps {
  session: {
    id: string;
    countNumber: string;
    scopeType: string;
    category: { id: string; name: string } | null;
    status: string;
    createdBy: { id: string; fullName: string };
    approvedBy: { id: string; fullName: string } | null;
    reconciledAt: string | null;
    notes: string | null;
    createdAt: string;
    items: CountItemView[];
  };
  canAdjust: boolean;
  canApproveCount: boolean;
}

export function StockCountDetail({
  session,
  canAdjust,
  canApproveCount,
}: StockCountDetailProps) {
  const { t } = useLocale();
  const { toast } = useToast();
  const router = useRouter();

  const [values, setValues] = React.useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const item of session.items) {
      map[item.productId] = item.countedQty ?? "";
    }
    return map;
  });
  const [notesMap, setNotesMap] = React.useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const item of session.items) {
      map[item.productId] = item.notes ?? "";
    }
    return map;
  });

  const [saving, setSaving] = React.useState(false);
  const [approving, setApproving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = React.useState(false);

  const handleScanToCount = async (code: string) => {
    try {
      const res = await fetch(`/api/v1/products/lookup?q=${encodeURIComponent(code)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      const matched = json?.ok ? (json.data?.items?.[0] as { id: string; name: string } | undefined) : undefined;
      if (!matched) {
        toast({ title: `Unknown barcode: ${code}`, variant: "destructive" });
        return;
      }
      const inSheet = session.items.find((it) => it.productId === matched.id);
      if (!inSheet) {
        toast({
          title: `${matched.name} is outside this stock count scope`,
          variant: "destructive",
        });
        return;
      }
      setValues((prev) => {
        const cur = Number(prev[inSheet.productId] || 0);
        return { ...prev, [inSheet.productId]: String(cur + 1) };
      });
      toast({ title: `Counted +1 ${inSheet.productName}`, description: `Scanned ${code}` });
    } catch {
      toast({ title: "Barcode lookup error", variant: "destructive" });
    }
  };

  const isLocked = session.status === "RECONCILED" || session.status === "CANCELLED";

  const handleSaveCounts = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = {
        items: session.items.map((item) => ({
          productId: item.productId,
          countedQty:
            values[item.productId] !== undefined && values[item.productId]!.trim() !== ""
              ? values[item.productId]!.trim()
              : null,
          notes: notesMap[item.productId]?.trim() || null,
        })),
      };

      const res = await fetch(`/api/v1/inventory/stock-counts/${session.id}/items`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Failed to save stock counts");
        setSaving(false);
        return;
      }

      toast({ title: "Counts saved", description: `${session.countNumber} updated.` });
      router.refresh();
    } catch {
      setErrorMsg("Network error saving counts");
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    setApproving(true);
    setErrorMsg(null);

    try {
      // Save latest entered values before approving
      const savePayload = {
        items: session.items.map((item) => ({
          productId: item.productId,
          countedQty:
            values[item.productId] !== undefined && values[item.productId]!.trim() !== ""
              ? values[item.productId]!.trim()
              : null,
          notes: notesMap[item.productId]?.trim() || null,
        })),
      };

      const saveRes = await fetch(`/api/v1/inventory/stock-counts/${session.id}/items`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(savePayload),
      });
      const saveJson = await saveRes.json();
      if (!saveRes.ok || !saveJson.ok) {
        setErrorMsg(saveJson?.error?.message || "Failed to save counts before approval");
        setApproving(false);
        return;
      }

      const approveRes = await fetch(`/api/v1/inventory/stock-counts/${session.id}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      });
      const approveJson = await approveRes.json();
      if (!approveRes.ok || !approveJson.ok) {
        setErrorMsg(approveJson?.error?.message || "Failed to approve stock count");
        setApproving(false);
        return;
      }

      toast({
        title: "Stock count reconciled",
        description: `${session.countNumber} approved and posted to inventory ledger.`,
      });
      router.refresh();
    } catch {
      setErrorMsg("Network error while approving count");
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
            <Link href="/inventory">
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Back to Inventory
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-bold text-primary">{session.countNumber}</h1>
            <Badge
              className={
                session.status === "RECONCILED"
                  ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                  : "bg-amber-100 text-amber-800 hover:bg-amber-100"
              }
            >
              {session.status}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Scope: {session.scopeType}
            {session.category ? ` (${session.category.name})` : ""} · Created by{" "}
            {session.createdBy.fullName}
            {session.approvedBy ? ` · Approved by ${session.approvedBy.fullName}` : ""}
          </p>
        </div>

        {!isLocked ? (
          <div className="flex flex-wrap gap-2">
            {canAdjust ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setScannerOpen(true)}
                  className="border-[#16B8A6]/40 text-navy"
                >
                  <ScanBarcode className="mr-1.5 h-4 w-4 text-[#16B8A6]" />
                  Scan Count (+1)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSaveCounts}
                  disabled={saving || approving}
                >
                  <Save className="mr-1.5 h-4 w-4" />
                  {saving ? t.inventory.submitting : t.inventory.saveCounts}
                </Button>
              </>
            ) : null}

            {canApproveCount ? (
              <Button
                type="button"
                onClick={handleApprove}
                disabled={saving || approving}
                className="bg-accent text-accent-foreground hover:bg-accent/90"
              >
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                {approving ? "Reconciling..." : t.inventory.approveReconcile}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errorMsg}
        </div>
      ) : null}

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.inventory.product}</TableHead>
                  <TableHead className="text-right">{t.inventory.snapshotQty}</TableHead>
                  <TableHead className="text-right">{t.inventory.liveQty}</TableHead>
                  <TableHead className="w-40 text-right">{t.inventory.countedQty}</TableHead>
                  <TableHead className="text-right">{t.inventory.variance}</TableHead>
                  <TableHead>{t.inventory.notes}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {session.items.map((item) => {
                  const enteredStr = values[item.productId] ?? "";
                  const hasEntered = enteredStr.trim() !== "";
                  const liveNum = Number(item.liveOnHandQty);
                  const previewVariance = isLocked
                    ? item.varianceQty
                    : hasEntered
                      ? (Number(enteredStr) - liveNum).toFixed(3)
                      : null;

                  const varianceNum = previewVariance !== null ? Number(previewVariance) : 0;

                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="font-medium text-primary">{item.productName}</div>
                        <div className="text-xs text-muted-foreground">{item.sku}</div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {item.systemQtySnapshot} {item.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums text-primary">
                        {item.liveOnHandQty} {item.baseUnitSymbol}
                      </TableCell>
                      <TableCell className="text-right">
                        {isLocked || !canAdjust ? (
                          <span className="font-semibold tabular-nums">
                            {item.countedQty ?? "—"} {item.countedQty ? item.baseUnitSymbol : ""}
                          </span>
                        ) : (
                          <Input
                            type="number"
                            step="0.001"
                            min="0"
                            value={enteredStr}
                            onChange={(e) =>
                              setValues((prev) => ({
                                ...prev,
                                [item.productId]: e.target.value,
                              }))
                            }
                            placeholder={item.liveOnHandQty}
                            className="h-9 text-right tabular-nums"
                          />
                        )}
                      </TableCell>
                      <TableCell
                        className={`text-right font-semibold tabular-nums ${
                          previewVariance === null
                            ? "text-muted-foreground"
                            : varianceNum > 0
                              ? "text-emerald-700"
                              : varianceNum < 0
                                ? "text-destructive"
                                : "text-muted-foreground"
                        }`}
                      >
                        {previewVariance === null
                          ? "—"
                          : `${varianceNum > 0 ? "+" : ""}${previewVariance} ${item.baseUnitSymbol}`}
                      </TableCell>
                      <TableCell>
                        {isLocked || !canAdjust ? (
                          <span className="text-xs text-muted-foreground">{item.notes || "—"}</span>
                        ) : (
                          <Input
                            value={notesMap[item.productId] ?? ""}
                            onChange={(e) =>
                              setNotesMap((prev) => ({
                                ...prev,
                                [item.productId]: e.target.value,
                              }))
                            }
                            placeholder="Optional note"
                            className="h-9"
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        title="Scan Item to Count (+1)"
        description="Scan shelf items to increment counted quantities in this stock count sheet."
        onDetected={(code) => void handleScanToCount(code)}
      />
    </div>
  );
}
