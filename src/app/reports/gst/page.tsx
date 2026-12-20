import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { GstFilingConsole } from "@/components/reports/gst-filing-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { generateGstFilingReport } from "@/modules/reports/gst-filing.service";

export const dynamic = "force-dynamic";

export default async function GstFilingPage() {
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
        <ErrorBanner title="Restricted Access" message="Missing finance:view_pnl permission." />
      </AppShell>
    );
  }

  const report = await generateGstFilingReport(auth.storeId, { preset: "this_month" });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <GstFilingConsole initialReport={report} />
    </AppShell>
  );
}
