import { notFound, redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCategories, listStoreUnits } from "@/modules/catalog/category.service";
import { getProductById } from "@/modules/catalog/product.queries";

export const dynamic = "force-dynamic";

export default async function EditProductPage({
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

  const { id } = await params;
  const canViewCost = hasPermission(auth.role, "product:view_cost");

  const [categories, units, product] = await Promise.all([
    listCategories(auth.storeId, true),
    listStoreUnits(auth.storeId),
    getProductById(auth.storeId, id, canViewCost).catch(() => null),
  ]);

  if (!product) {
    notFound();
  }

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ProductForm
        categories={categories}
        units={units}
        canViewCost={canViewCost}
        initialProduct={product}
      />
    </AppShell>
  );
}
