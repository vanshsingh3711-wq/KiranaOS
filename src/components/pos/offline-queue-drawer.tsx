"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, CloudOff, RefreshCw, ShieldAlert, Trash2, Upload } from "lucide-react";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { OfflineQueuedSale } from "@/modules/offline/pos-queue";

export function OfflineQueueDrawer({
  open,
  onOpenChange,
  isOnline,
  syncing,
  records,
  onSyncNow,
  onLoadConflictToCart,
  onOverrideCreditRetry,
  onDiscardRecord,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  isOnline: boolean;
  syncing: boolean;
  records: OfflineQueuedSale[];
  onSyncNow: () => void;
  onLoadConflictToCart: (record: OfflineQueuedSale) => void;
  onOverrideCreditRetry: (record: OfflineQueuedSale) => void;
  onDiscardRecord: (localId: string) => void;
}) {
  const pendingOrConflict = records.filter((r) => r.status !== "SYNCED");
  const synced = records.filter((r) => r.status === "SYNCED").slice(-10).reverse();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl bg-card">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-primary">
            <CloudOff className="h-5 w-5 text-[#16B8A6]" />
            Offline POS Sync Queue ({pendingOrConflict.length} pending)
          </DialogTitle>
          <DialogDescription>
            Bills saved during internet drops are stored in IndexedDB with idempotency keys and replayed safely when reconnected.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-[#F4F7FA] p-3 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${isOnline ? "bg-emerald-500" : "bg-amber-500"}`}
            />
            <span className="font-semibold text-navy">
              {isOnline ? "Online — Ready to Sync" : "Offline Mode Active"}
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!isOnline || syncing || pendingOrConflict.length === 0}
            onClick={onSyncNow}
            className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing..." : "Sync Pending Bills"}
          </Button>
        </div>

        <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {pendingOrConflict.length === 0 && synced.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No offline-queued POS bills stored on this terminal.
            </p>
          ) : null}

          {pendingOrConflict.map((rec) => (
            <div
              key={rec.localId}
              className={`space-y-2 rounded-md border p-3 text-xs ${
                rec.status === "CONFLICT"
                  ? "border-destructive/50 bg-destructive/5"
                  : "border-amber-300 bg-amber-50/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-navy">
                    {rec.customerName || "Walk-in Customer"}
                  </span>{" "}
                  · {rec.itemCount} item(s) ·{" "}
                  <span className="font-bold text-navy">
                    <MoneyDisplay amount={rec.grandTotal} />
                  </span>
                </div>
                <Badge variant={rec.status === "CONFLICT" ? "destructive" : "outline"}>
                  {rec.status}
                </Badge>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Queued {new Date(rec.createdAt).toLocaleString("en-IN")} · Attempts: {rec.attempts}
              </div>

              {rec.lastError ? (
                <div className="flex items-start gap-1.5 rounded bg-white/90 px-2.5 py-1.5 text-[11px] text-destructive">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    {rec.conflictCode ? <strong>[{rec.conflictCode}] </strong> : null}
                    {rec.lastError}
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onLoadConflictToCart(rec)}
                >
                  <Upload className="mr-1 h-3 w-3" />
                  Load into Cart
                </Button>
                {rec.status === "CONFLICT" && rec.conflictCode === "CREDIT_LIMIT_EXCEEDED" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onOverrideCreditRetry(rec)}
                  >
                    <ShieldAlert className="mr-1 h-3 w-3 text-amber-600" />
                    Override Limit &amp; Retry
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onDiscardRecord(rec.localId)}
                  className="ml-auto text-destructive hover:text-destructive"
                >
                  <Trash2 className="mr-1 h-3 w-3" />
                  Discard
                </Button>
              </div>
            </div>
          ))}

          {synced.length > 0 ? (
            <div className="space-y-1.5 border-t border-border pt-3">
              <p className="text-[11px] font-semibold uppercase text-muted-foreground">
                Recently Synced ({synced.length})
              </p>
              {synced.map((rec) => (
                <div
                  key={rec.localId}
                  className="flex items-center justify-between rounded border border-border bg-white px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="font-mono font-semibold text-navy">
                      {rec.serverInvoiceNumber || "Synced"}
                    </span>
                    <span className="text-muted-foreground">
                      (<MoneyDisplay amount={rec.grandTotal} />)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {rec.serverSaleId ? (
                      <Link
                        href={`/sales/${rec.serverSaleId}`}
                        className="font-medium text-[#16B8A6] hover:underline"
                      >
                        Open Bill
                      </Link>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onDiscardRecord(rec.localId)}
                      className="text-muted-foreground hover:text-navy"
                      aria-label="Clear history entry"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
