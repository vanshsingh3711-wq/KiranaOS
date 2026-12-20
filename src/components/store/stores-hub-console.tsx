"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Plus,
  Store as StoreIcon,
} from "lucide-react";
import { MoneyDisplay } from "@/components/shared/money-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { ConsolidatedBusinessHub } from "@/modules/store/multistore.service";

interface TransferHistoryRow {
  id: string;
  transferNumber: string;
  sourceStore: { id: string; name: string; code: string };
  destinationStore: { id: string; name: string; code: string };
  status: string;
  totalCostValue: string;
  notes: string | null;
  createdByName: string;
  createdAt: string;
  items: Array<{
    id: string;
    sku: string;
    productName: string;
    baseQty: string;
    lineCostTotal: string;
  }>;
}

interface SourceProductOption {
  id: string;
  name: string;
  sku: string;
  onHandQty: string;
  baseUnitSymbol: string;
}

export function StoresHubConsole({
  initialHub,
  initialTransfers,
  sourceProducts,
  isOwner,
  canTransfer,
}: {
  initialHub: ConsolidatedBusinessHub;
  initialTransfers: TransferHistoryRow[];
  sourceProducts: SourceProductOption[];
  isOwner: boolean;
  canTransfer: boolean;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [hub, setHub] = React.useState(initialHub);
  const [transfers, setTransfers] = React.useState(initialTransfers);
  const [switchingId, setSwitchingId] = React.useState<string | null>(null);

  // Add Branch Modal
  const [addOpen, setAddOpen] = React.useState(false);
  const [branchName, setBranchName] = React.useState("");
  const [branchCode, setBranchCode] = React.useState("");
  const [branchPhone, setBranchPhone] = React.useState("");
  const [branchGstin, setBranchGstin] = React.useState("");
  const [branchAddress, setBranchAddress] = React.useState("");
  const [creatingBranch, setCreatingBranch] = React.useState(false);

  // Inter-Store Stock Transfer Form
  const otherStores = hub.branches.filter((b) => b.id !== hub.activeStoreId && b.isActive);
  const [destStoreId, setDestStoreId] = React.useState(otherStores[0]?.id ?? "");
  const [transferProdId, setTransferProdId] = React.useState(sourceProducts[0]?.id ?? "");
  const resolvedDestStoreId = otherStores.some((s) => s.id === destStoreId)
    ? destStoreId
    : (otherStores[0]?.id ?? "");
  const resolvedTransferProdId = sourceProducts.some((p) => p.id === transferProdId)
    ? transferProdId
    : (sourceProducts[0]?.id ?? "");
  const [transferQty, setTransferQty] = React.useState("1");
  const [transferNotes, setTransferNotes] = React.useState("");
  const [transferring, setTransferring] = React.useState(false);

  const reloadHub = async () => {
    const [hubRes, trRes] = await Promise.all([
      fetch("/api/v1/stores"),
      fetch("/api/v1/stores/transfers"),
    ]);
    const hJson = await hubRes.json();
    const tJson = await trRes.json();
    if (hubRes.ok && hJson.ok) setHub(hJson.data as ConsolidatedBusinessHub);
    if (trRes.ok && tJson.ok) setTransfers(tJson.data as TransferHistoryRow[]);
  };

  const handleSwitchStore = async (targetStoreId: string) => {
    setSwitchingId(targetStoreId);
    try {
      const res = await fetch("/api/v1/stores/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetStoreId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Switch failed",
          description: json?.error?.message || "Could not switch store",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: `Switched active branch to ${json.data.name}`,
        description: "Dashboard, POS, and Inventory now reflect this store.",
      });
      await reloadHub();
      router.refresh();
    } finally {
      setSwitchingId(null);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBranch(true);
    try {
      const res = await fetch("/api/v1/stores", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: branchName.trim(),
          code: branchCode.trim() || undefined,
          phone: branchPhone.trim() || null,
          gstin: branchGstin.trim() || null,
          address: branchAddress.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Failed to add branch",
          description: json?.error?.message || "Check fields",
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Branch store created", description: `${json.data.name} (${json.data.code})` });
      setAddOpen(false);
      setBranchName("");
      setBranchCode("");
      setBranchPhone("");
      setBranchGstin("");
      setBranchAddress("");
      await reloadHub();
      router.refresh();
    } finally {
      setCreatingBranch(false);
    }
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedDestStoreId || !resolvedTransferProdId) return;
    setTransferring(true);
    try {
      const res = await fetch("/api/v1/stores/transfers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          sourceStoreId: hub.activeStoreId,
          destinationStoreId: resolvedDestStoreId,
          notes: transferNotes.trim() || null,
          items: [{ sourceProductId: resolvedTransferProdId, qtyBase: transferQty.trim() }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast({
          title: "Stock transfer failed",
          description: json?.error?.message || "Check available stock",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: `Transfer ${json.data.transferNumber} completed`,
        description: `Moved ₹${json.data.totalCostValue} inventory between branches.`,
      });
      setTransferNotes("");
      await reloadHub();
      router.refresh();
    } finally {
      setTransferring(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-navy">
            <Building2 className="h-6 w-6 text-[#16B8A6]" />
            {hub.businessName} — Multi-Store Consolidated Hub
          </h1>
          <p className="text-sm text-muted-foreground">
            Consolidated month-to-date financials across {hub.totals.branchCount} branch(es) &amp; WAC-balanced stock transfers.
          </p>
        </div>

        {isOwner ? (
          <Button
            type="button"
            onClick={() => setAddOpen(true)}
            className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add Branch Store
          </Button>
        ) : null}
      </div>

      {/* Business-Wide Consolidated Totals */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Consolidated MTD Sales</p>
            <p className="mt-1 text-2xl font-bold text-navy tabular-nums">
              <MoneyDisplay amount={hub.totals.mtdNetRevenue} />
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Consolidated MTD Net Profit</p>
            <p className="mt-1 text-2xl font-bold text-navy tabular-nums">
              <MoneyDisplay amount={hub.totals.mtdNetProfit} />
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Total Stock Asset (WAC)</p>
            <p className="mt-1 text-2xl font-bold text-navy tabular-nums">
              <MoneyDisplay amount={hub.totals.inventoryAssetValue} />
            </p>
          </CardContent>
        </Card>
        <Card className="bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Udhaar / Supplier Payables</p>
            <p className="mt-1 text-sm font-bold text-navy tabular-nums">
              AR <MoneyDisplay amount={hub.totals.customerReceivables} /> · AP{" "}
              <MoneyDisplay amount={hub.totals.supplierPayables} />
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Branch Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {hub.branches.map((b) => (
          <Card
            key={b.id}
            className={`bg-white ${b.isCurrent ? "border-[#16B8A6] ring-1 ring-[#16B8A6]/40" : "border-border"}`}
          >
            <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base text-navy">
                  <StoreIcon className="h-4 w-4 text-[#16B8A6]" />
                  {b.name}
                </CardTitle>
                <p className="font-mono text-xs text-muted-foreground">
                  {b.code} {b.gstin ? `· GSTIN ${b.gstin}` : ""}
                </p>
              </div>
              {b.isCurrent ? (
                <Badge className="bg-[#16B8A6] text-white hover:bg-[#16B8A6]">
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  Active Session
                </Badge>
              ) : isOwner ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={switchingId === b.id}
                  onClick={() => void handleSwitchStore(b.id)}
                >
                  {switchingId === b.id ? "Switching..." : "Switch Here"}
                </Button>
              ) : null}
            </CardHeader>
            <CardContent className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-muted-foreground">MTD Sales</span>
                <div className="font-bold text-navy">
                  <MoneyDisplay amount={b.mtdNetRevenue} />
                </div>
              </div>
              <div>
                <span className="text-muted-foreground">Stock Asset</span>
                <div className="font-bold text-navy">
                  <MoneyDisplay amount={b.inventoryAssetValue} />
                </div>
              </div>
              <div>
                <span className="text-muted-foreground">SKUs / Low</span>
                <div className="font-bold text-navy">
                  {b.activeSkuCount} / <span className="text-amber-600">{b.lowStockCount}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Inter-Store Stock Transfer Panel */}
      {canTransfer && otherStores.length > 0 && sourceProducts.length > 0 ? (
        <Card className="border-border bg-white">
          <CardHeader className="border-b border-border bg-[#F4F7FA]/70 py-3">
            <CardTitle className="flex items-center gap-2 text-base text-navy">
              <ArrowLeftRight className="h-4 w-4 text-[#16B8A6]" />
              Inter-Branch Stock Transfer (From Active Branch)
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <form onSubmit={handleExecuteTransfer} className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium text-navy">Destination Branch</label>
                <select
                  value={resolvedDestStoreId}
                  onChange={(e) => setDestStoreId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-navy"
                  required
                >
                  {otherStores.map((os) => (
                    <option key={os.id} value={os.id}>
                      {os.name} ({os.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="mb-1 block text-xs font-medium text-navy">Source Product</label>
                <select
                  value={resolvedTransferProdId}
                  onChange={(e) => setTransferProdId(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-navy"
                  required
                >
                  {sourceProducts.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.name} ({sp.onHandQty} {sp.baseUnitSymbol})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-navy">Base Qty</label>
                <Input
                  type="number"
                  step="0.001"
                  min="0.001"
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                  className="h-9"
                  required
                />
              </div>
              <div className="md:col-span-3 flex items-end">
                <Button
                  type="submit"
                  disabled={transferring}
                  className="h-9 w-full bg-[#172B4D] text-white hover:bg-[#10203b]"
                >
                  {transferring ? "Transferring..." : "Execute Stock Transfer"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Transfer Ledger History */}
      <Card className="border-border bg-white">
        <CardHeader className="border-b border-border py-3">
          <CardTitle className="text-base text-navy">Inter-Branch Transfer History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {transfers.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              No inter-branch stock transfers recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Transfer #</TableHead>
                    <TableHead>From → To</TableHead>
                    <TableHead>Items</TableHead>
                    <TableHead className="text-right">Asset Value (WAC)</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transfers.map((tr) => (
                    <TableRow key={tr.id}>
                      <TableCell className="font-mono text-xs font-semibold text-navy">
                        {tr.transferNumber}
                      </TableCell>
                      <TableCell className="text-xs">
                        {tr.sourceStore.name} → {tr.destinationStore.name}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {tr.items.map((i) => `${i.productName} × ${i.baseQty}`).join(", ")}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-navy">
                        <MoneyDisplay amount={tr.totalCostValue} />
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(tr.createdAt).toLocaleDateString("en-IN")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Branch Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle className="text-primary">Add Branch Store</DialogTitle>
            <DialogDescription>
              Provisions an isolated Chart of Accounts, Units, and Inventory ledger under {hub.businessName}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateBranch} className="space-y-3">
            <Input
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="Branch Name (e.g. Kothrud Extension) *"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                placeholder="Branch Code (Optional)"
              />
              <Input
                value={branchPhone}
                onChange={(e) => setBranchPhone(e.target.value)}
                placeholder="Phone"
              />
            </div>
            <Input
              value={branchGstin}
              onChange={(e) => setBranchGstin(e.target.value)}
              placeholder="GSTIN (Optional)"
            />
            <Input
              value={branchAddress}
              onChange={(e) => setBranchAddress(e.target.value)}
              placeholder="Address"
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creatingBranch}
                className="bg-[#16B8A6] text-white hover:bg-[#13a090]"
              >
                {creatingBranch ? "Creating..." : "Create Branch"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
