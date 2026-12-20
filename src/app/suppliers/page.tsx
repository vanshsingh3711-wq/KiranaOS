import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { SuppliersConsole } from "@/components/suppliers/suppliers-console";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listSuppliers } from "@/modules/suppliers/supplier.service";

export const dynamic = "force-dynamic";

export default async function SuppliersPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "supplier:read_write")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing supplier:read_write permission." />
      </AppShell>
    );
  }

  const result = await listSuppliers(auth.storeId, {
    isActive: "true",
    page: 1,
    pageSize: 100,
  });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <SuppliersConsole
        initialSuppliers={result.items}
        initialTotalPayable={result.summary.totalPayable}
      />
    </AppShell>
  );
}
