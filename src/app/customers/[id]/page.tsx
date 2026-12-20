import { notFound, redirect } from "next/navigation";
import { CustomerLedgerView } from "@/components/customers/customer-ledger-view";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getCustomerById, listCustomerLedger } from "@/modules/customers/customer.queries";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({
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

  if (!hasPermission(auth.role, "customer:read_write")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing customer:read_write permission." />
      </AppShell>
    );
  }

  const { id } = await params;

  let customer;
  let ledger;
  try {
    [customer, ledger] = await Promise.all([
      getCustomerById(auth.storeId, id),
      listCustomerLedger(auth.storeId, id, { format: "json", page: 1, pageSize: 50 }),
    ]);
  } catch {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <CustomerLedgerView
        customer={customer}
        initialLedger={ledger.items}
        canUndoPayment={hasPermission(auth.role, "pos:void_sale")}
      />
    </AppShell>
  );
}
