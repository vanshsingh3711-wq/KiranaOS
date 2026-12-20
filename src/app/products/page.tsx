import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ProductsList } from "@/components/catalog/products-list";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCategories } from "@/modules/catalog/category.service";
import { listProducts } from "@/modules/catalog/product.queries";

export const dynamic = "force-dynamic";

export default async function ProductsPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canRead = hasPermission(auth.role, "product:read");
  if (!canRead) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner title="Restricted Access" message="Missing product:read permission." />
      </AppShell>
    );
  }

  const canWrite = hasPermission(auth.role, "product:write");
  const canViewCost = hasPermission(auth.role, "product:view_cost");

  const [productsResult, categories] = await Promise.all([
    listProducts(auth.storeId, { page: 1, pageSize: 25, isActive: "true" }, canViewCost),
    listCategories(auth.storeId, false),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ProductsList
        initialProducts={productsResult.items}
        initialMeta={productsResult.meta}
        categories={categories}
        canWrite={canWrite}
        canViewCost={canViewCost}
      />
    </AppShell>
  );
}
