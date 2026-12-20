import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { StaffConsole } from "@/components/staff/staff-console";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getStaffActivitySummary, listStaffMembers } from "@/modules/staff/staff.service";

export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "staff:manage")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner
          title="Restricted Access"
          message="Missing staff:manage permission to manage store accounts."
        />
      </AppShell>
    );
  }

  const [initialStaff, initialActivity] = await Promise.all([
    listStaffMembers(auth.storeId),
    getStaffActivitySummary(auth.storeId),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <StaffConsole
        initialStaff={initialStaff}
        initialActivity={initialActivity}
        currentUserId={auth.userId}
      />
    </AppShell>
  );
}
