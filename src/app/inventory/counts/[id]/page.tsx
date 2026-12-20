import { notFound, redirect } from "next/navigation";
import { StockCountDetail } from "@/components/inventory/stock-count-detail";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getStockCountSession } from "@/modules/inventory/stock-count.service";

export const dynamic = "force-dynamic";

export default async function StockCountDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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

  const { id } = await params;
  const canAdjust = hasPermission(auth.role, "inventory:adjust");
  const canApproveCount = hasPermission(auth.role, "inventory:approve_count");
  const canViewCost = hasPermission(auth.role, "product:view_cost");

  let session;
  try {
    session = await getStockCountSession(auth.storeId, id, canViewCost);
  } catch {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <StockCountDetail
        session={session}
        canAdjust={canAdjust}
        canApproveCount={canApproveCount}
      />
    </AppShell>
  );
}
