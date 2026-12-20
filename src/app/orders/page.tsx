import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { MerchantOrdersConsole } from "@/components/online-orders/merchant-orders-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Button } from "@/components/ui/button";
import { FEATURE_KEYS, hasEntitlement } from "@/modules/auth/entitlements";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";
import { listMerchantOnlineOrders } from "@/modules/online-orders/merchant-orders.service";

export const dynamic = "force-dynamic";

export default async function MerchantOnlineOrdersPage() {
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

  if (!hasEntitlement(auth, FEATURE_KEYS.ONLINE_STORE)) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <ErrorBanner
            title="Online Store Add-On Required"
            message="Enable the Online Store subscription plan to accept and manage customer storefront orders."
          />
          <Button asChild variant="outline" className="mt-4">
            <Link href="/settings">Review Storefront Settings</Link>
          </Button>
        </div>
      </AppShell>
    );
  }

  const [ordersRes, productsRes] = await Promise.all([
    listMerchantOnlineOrders({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      query: {
        status: "ALL",
        fulfillmentType: "ALL",
        paymentStatus: "ALL",
        page: 1,
        pageSize: 20,
      },
    }),
    listProducts(auth.storeId, { page: 1, pageSize: 100, isActive: "true" }, false),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <MerchantOrdersConsole
        storeName={auth.store.name}
        initialItems={ordersRes.items}
        initialCounts={ordersRes.countsByStatus}
        canCancel={hasPermission(auth.role, "pos:void_sale")}
        canRefund={hasPermission(auth.role, "pos:sales_return")}
        substituteOptions={productsRes.items.map((p) => ({
          id: p.id,
          name: p.name,
          sellingPrice: p.onlinePriceOverride ?? p.sellingPrice,
          unitSymbol: p.defaultSaleUnit.symbol,
        }))}
      />
    </AppShell>
  );
}
