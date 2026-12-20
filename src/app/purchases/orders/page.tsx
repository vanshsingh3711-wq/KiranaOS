import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import type { PurchaseFormProductOption } from "@/components/purchases/purchase-entry-form";
import { PurchaseOrdersConsole } from "@/components/purchases/purchase-orders-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";
import { listPurchaseOrders } from "@/modules/purchases/po.service";
import { listSuppliers } from "@/modules/suppliers/supplier.service";

export const dynamic = "force-dynamic";

export default async function PurchaseOrdersPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "purchase:write")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing purchase:write permission." />
      </AppShell>
    );
  }

  const [ordersResult, suppliersResult, productsResult] = await Promise.all([
    listPurchaseOrders(auth.storeId, { page: 1, pageSize: 50 }),
    listSuppliers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }),
    listProducts(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }, true),
  ]);

  const formProducts: PurchaseFormProductOption[] = productsResult.items.map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    gstRate: p.gstRate,
    purchasePrice: p.purchasePrice ?? "0.00",
    trackBatches: p.trackBatches,
    trackExpiry: p.trackExpiry,
    defaultPurchaseUnitId: p.defaultPurchaseUnit.id,
    units: p.units.map((u) => ({
      unitId: u.unitId,
      symbol: u.symbol,
      name: u.name,
      factorToBase: u.factorToBase,
    })),
  }));

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PurchaseOrdersConsole
        initialOrders={ordersResult.items}
        suppliers={suppliersResult.items.map((s) => ({ id: s.id, name: s.name }))}
        products={formProducts}
      />
    </AppShell>
  );
}
