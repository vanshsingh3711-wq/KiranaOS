import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { QuickEntryConsole } from "@/components/quick-entry/quick-entry-console";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getQuickEntryWorkspaceData } from "@/modules/quick-entry/quick-entry.queries";

export const dynamic = "force-dynamic";

export default async function QuickEntryPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const workspaceData = await getQuickEntryWorkspaceData(auth);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <QuickEntryConsole initialData={workspaceData} />
    </AppShell>
  );
}
