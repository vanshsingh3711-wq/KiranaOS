import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { MerchantRecommendationsConsole } from "@/components/recommendations/merchant-recommendations-console";
import { ErrorBanner } from "@/components/shared/error-banner";
import { Button } from "@/components/ui/button";
import { FEATURE_KEYS, hasEntitlement } from "@/modules/auth/entitlements";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";
import {
  getMerchantRecommendationAnalytics,
  getMerchantRecommendationConfig,
  listMerchantRelations,
  listMerchantRules,
} from "@/modules/recommendations/analytics.service";

export const dynamic = "force-dynamic";

export default async function MerchantRecommendationsPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canViewPage =
    hasPermission(auth.role, "store:settings") || hasPermission(auth.role, "product:write");
  if (!canViewPage) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner
          title="Restricted Access"
          message="Missing permission to manage storefront recommendations."
        />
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
            message="Enable the Online Store subscription plan to configure smart product suggestions and view performance analytics."
          />
          <Button asChild variant="outline" className="mt-4">
            <Link href="/settings">Review Storefront Settings</Link>
          </Button>
        </div>
      </AppShell>
    );
  }

  const canEditConfig = hasPermission(auth.role, "store:settings");
  const canEditRelations = hasPermission(auth.role, "product:write");
  const canViewAnalytics =
    hasPermission(auth.role, "finance:view_pnl") || hasPermission(auth.role, "store:settings");

  const scope = { tenantId: auth.tenantId, storeId: auth.storeId };
  const [configData, rules, relations, analytics, productsRes] = await Promise.all([
    getMerchantRecommendationConfig(scope),
    listMerchantRules(scope),
    listMerchantRelations(scope),
    canViewAnalytics ? getMerchantRecommendationAnalytics(scope, {}) : Promise.resolve(null),
    listProducts(auth.storeId, { page: 1, pageSize: 100, isActive: "true" }, false),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <MerchantRecommendationsConsole
        storeName={auth.store.name}
        canEditConfig={canEditConfig}
        canEditRelations={canEditRelations}
        canViewAnalytics={canViewAnalytics}
        products={productsRes.items.map((p) => ({ id: p.id, name: p.name }))}
        initialSettings={configData.settings}
        initialLastComputedAt={configData.lastComputedAt}
        initialCounts={configData.counts}
        initialRules={rules}
        initialRelations={relations}
        initialAnalytics={analytics}
      />
    </AppShell>
  );
}
