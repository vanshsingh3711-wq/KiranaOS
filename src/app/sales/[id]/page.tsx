import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { SaleReceiptView } from "@/components/pos/sale-receipt-view";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getSaleById } from "@/modules/pos/sale.service";

export const dynamic = "force-dynamic";

export default async function SaleReceiptPage({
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

  if (!hasPermission(auth.role, "pos:sell")) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing pos:sell permission." />
      </AppShell>
    );
  }

  const { id } = await params;
  const canViewCost = hasPermission(auth.role, "product:view_cost");

  let sale;
  try {
    sale = await getSaleById(auth.storeId, id, canViewCost);
  } catch {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <SaleReceiptView
        sale={sale}
        canVoid={hasPermission(auth.role, "pos:void_sale")}
        canReturn={hasPermission(auth.role, "pos:sales_return")}
      />
    </AppShell>
  );
}
