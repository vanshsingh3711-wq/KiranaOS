import { redirect } from "next/navigation";
import { CustomersConsole } from "@/components/customers/customers-console";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCustomers } from "@/modules/customers/customer.queries";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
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

  const result = await listCustomers(auth.storeId, {
    isActive: "true",
    page: 1,
    pageSize: 100,
  });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <CustomersConsole
        initialCustomers={result.items}
        initialSummary={result.summary}
      />
    </AppShell>
  );
}
