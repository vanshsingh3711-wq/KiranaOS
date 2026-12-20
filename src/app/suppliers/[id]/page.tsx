import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { SupplierLedgerView } from "@/components/suppliers/supplier-ledger-view";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getSupplierById, listSupplierLedger } from "@/modules/suppliers/supplier.service";

export const dynamic = "force-dynamic";

export default async function SupplierDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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

  const { id } = await params;

  let supplier;
  let ledger;
  try {
    [supplier, ledger] = await Promise.all([
      getSupplierById(auth.storeId, id),
      listSupplierLedger(auth.storeId, id, { page: 1, pageSize: 50 }),
    ]);
  } catch {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <SupplierLedgerView
        supplier={supplier}
        initialLedger={ledger.items}
        canPay={hasPermission(auth.role, "supplier:pay")}
      />
    </AppShell>
  );
}
