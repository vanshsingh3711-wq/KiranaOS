import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { RestockingConsole } from "@/components/inventory/restocking-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getSmartRestockingPlan } from "@/modules/inventory/restocking.queries";
import { getSeasonalDemandForecast } from "@/modules/inventory/forecasting.queries";

export const dynamic = "force-dynamic";

export default async function SmartRestockingPage() {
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

  const plan = await getSmartRestockingPlan(auth.storeId, { leadDays: 14 });
  const forecast = await getSeasonalDemandForecast(auth.storeId, {
    horizonDays: 14,
    seasonalBoostPct: 0,
  });
  const canCreatePo = hasPermission(auth.role, "purchase:write");

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <RestockingConsole
        initialPlan={plan}
        initialForecast={forecast}
        canCreatePo={canCreatePo}
      />
    </AppShell>
  );
}
