import { redirect } from "next/navigation";
import { AuditConsole } from "@/components/audit/audit-console";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { listAuditLogs } from "@/modules/audit/audit.queries";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";

export const dynamic = "force-dynamic";

export default async function AuditPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "audit:view")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner
          title="Restricted Access"
          message="Missing audit:view permission to inspect audit logs."
        />
      </AppShell>
    );
  }

  const initial = await listAuditLogs(auth.storeId, { page: 1, pageSize: 25 });

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <AuditConsole
        initialItems={initial.items}
        initialFilters={initial.filters}
        initialMeta={initial.meta}
        canManageStaff={hasPermission(auth.role, "staff:manage")}
      />
    </AppShell>
  );
}
