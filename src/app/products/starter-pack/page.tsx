import { redirect } from "next/navigation";
import { StarterPackClient } from "@/components/catalog/starter-pack-client";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getStarterPackForStore } from "@/modules/catalog/starter-pack.service";

export const dynamic = "force-dynamic";

export default async function StarterPackPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  if (!hasPermission(auth.role, "product:write")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing product:write permission." />
      </AppShell>
    );
  }

  const data = await getStarterPackForStore(auth.storeId);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <StarterPackClient categories={data.categories} initialItems={data.items} />
    </AppShell>
  );
}
