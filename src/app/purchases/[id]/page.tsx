import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { PurchaseDetailView } from "@/components/purchases/purchase-detail-view";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getPurchaseById } from "@/modules/purchases/purchase.service";

export const dynamic = "force-dynamic";

export default async function PurchaseDetailPage({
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

  if (!hasPermission(auth.role, "purchase:write")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing purchase:write permission." />
      </AppShell>
    );
  }

  const { id } = await params;

  let purchase;
  try {
    purchase = await getPurchaseById(auth.storeId, id);
  } catch {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PurchaseDetailView purchase={purchase} />
    </AppShell>
  );
}
