import { redirect } from "next/navigation";
import { DashboardConsole } from "@/components/dashboard/dashboard-console";
import { AppShell } from "@/components/layout/app-shell";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getDashboardData } from "@/modules/dashboard/dashboard.queries";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const initialData = await getDashboardData(auth, { preset: "today" });

  return (
    <AppShell
      appName={auth.store.name}
      user={{
        fullName: auth.fullName,
        role: auth.role,
        permissions: auth.permissions,
      }}
    >
      <DashboardConsole initialData={initialData} />
    </AppShell>
  );
}
