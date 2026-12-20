import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { PurchasesConsole } from "@/components/purchases/purchases-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listPurchases } from "@/modules/purchases/purchase.service";
import { listSuppliers } from "@/modules/suppliers/supplier.service";

export const dynamic = "force-dynamic";

export default async function PurchasesPage() {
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

  const [purchasesResult, suppliersResult] = await Promise.all([
    listPurchases(auth.storeId, { page: 1, pageSize: 50 }),
    listSuppliers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PurchasesConsole
        initialPurchases={purchasesResult.items}
        suppliers={suppliersResult.items.map((s) => ({ id: s.id, name: s.name }))}
      />
    </AppShell>
  );
}
