import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ReportsCenter } from "@/components/reports/reports-center";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { REPORT_DEFINITIONS } from "@/modules/reports/reports.queries";

export const dynamic = "force-dynamic";

export default async function ReportsIndexPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const permSet = new Set(auth.permissions);
  const accessibleReports = REPORT_DEFINITIONS.filter((r) =>
    r.anyPermissions.some((p) => permSet.has(p)),
  );

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ReportsCenter reports={accessibleReports} />
    </AppShell>
  );
}
