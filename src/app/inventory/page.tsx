import { redirect } from "next/navigation";
import { InventoryConsole } from "@/components/inventory/inventory-console";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCategories } from "@/modules/catalog/category.service";
import { listInventoryBalances } from "@/modules/inventory/inventory.queries";
import { listStockCountSessions } from "@/modules/inventory/stock-count.service";

export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "product:read")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing product:read permission." />
      </AppShell>
    );
  }

  const canAdjust = hasPermission(auth.role, "inventory:adjust");
  const canViewCost = hasPermission(auth.role, "product:view_cost");

  const [balancesResult, categories, countsResult] = await Promise.all([
    listInventoryBalances(
      auth.storeId,
      {
        lowStockOnly: "false",
        zeroOrOutOnly: "false",
        isActive: "true",
        page: 1,
        pageSize: 100,
      },
      canViewCost,
    ),
    listCategories(auth.storeId, false),
    listStockCountSessions(auth.storeId, { page: 1, pageSize: 20 }),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <InventoryConsole
        initialBalances={balancesResult.items}
        initialSummary={balancesResult.summary}
        initialCounts={countsResult.items}
        categories={categories}
        canAdjust={canAdjust}
        canViewCost={canViewCost}
      />
    </AppShell>
  );
}
