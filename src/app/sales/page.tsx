import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { SalesHistoryConsole } from "@/components/pos/sales-history-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listSales } from "@/modules/pos/sale.service";

export const dynamic = "force-dynamic";

export default async function SalesPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "pos:sell")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing pos:sell permission." />
      </AppShell>
    );
  }

  const salesResult = await listSales(auth.storeId, { page: 1, pageSize: 50 });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <SalesHistoryConsole initialSales={salesResult.items} />
    </AppShell>
  );
}
