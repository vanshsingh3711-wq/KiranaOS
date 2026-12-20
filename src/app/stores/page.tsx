import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { StoresHubConsole } from "@/components/store/stores-hub-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listInventoryBalances } from "@/modules/inventory/inventory.queries";
import {
  getConsolidatedBusinessHub,
  listStoreTransfers,
} from "@/modules/store/multistore.service";

export const dynamic = "force-dynamic";

export default async function StoresHubPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "finance:view_pnl")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing finance:view_pnl permission." />
      </AppShell>
    );
  }

  const hub = await getConsolidatedBusinessHub(auth.storeId);
  const transfers = await listStoreTransfers(auth.storeId);
  const balances = await listInventoryBalances(
    auth.storeId,
    { lowStockOnly: "false", zeroOrOutOnly: "false", isActive: "true", page: 1, pageSize: 100 },
    false,
  );

  const sourceProducts = balances.items
    .filter((b) => Number(b.onHandQty) > 0)
    .map((b) => ({
      id: b.productId,
      name: b.name,
      sku: b.sku,
      onHandQty: b.onHandQty,
      baseUnitSymbol: b.baseUnit.symbol,
    }));

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <StoresHubConsole
        initialHub={hub}
        initialTransfers={transfers}
        sourceProducts={sourceProducts}
        isOwner={auth.role === "OWNER"}
        canTransfer={hasPermission(auth.role, "inventory:adjust")}
      />
    </AppShell>
  );
}
