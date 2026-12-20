import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ReportViewer } from "@/components/reports/report-viewer";
import { ErrorBanner } from "@/components/shared/error-banner";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { assertReportAccess, runReportQuery } from "@/modules/reports/reports.queries";
import { DomainError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export default async function DynamicReportPage({
  params,
}: {
  params: Promise<{ reportType: string }>;
}) {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const { reportType } = await params;

  try {
    assertReportAccess(auth, reportType);
  } catch (err) {
    const message = err instanceof DomainError ? err.message : "Report unavailable or restricted.";
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Report Unavailable" message={message} />
      </AppShell>
    );
  }

  const initialReport = await runReportQuery(auth, reportType, { preset: "this_month", page: 1 });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ReportViewer initialReport={initialReport} />
    </AppShell>
  );
}
