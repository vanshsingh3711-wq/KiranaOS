import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { PnlConsole } from "@/components/reports/pnl-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { generateManagementPnl } from "@/modules/accounting/pnl.service";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";

export const dynamic = "force-dynamic";

export default async function PnlReportPage() {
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
        <ErrorBanner
          title="Restricted Access"
          message="Missing finance:view_pnl permission to view Management Profit & Loss."
        />
      </AppShell>
    );
  }

  const initialReport = await generateManagementPnl(auth.storeId, { preset: "this_month" });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PnlConsole initialReport={initialReport} />
    </AppShell>
  );
}
