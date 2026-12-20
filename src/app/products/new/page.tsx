import { redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCategories, listStoreUnits } from "@/modules/catalog/category.service";

export const dynamic = "force-dynamic";

export default async function NewProductPage({
  searchParams,
}: {
  searchParams: Promise<{ barcode?: string }>;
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

  const { barcode } = await searchParams;

  const [categories, units] = await Promise.all([
    listCategories(auth.storeId, false),
    listStoreUnits(auth.storeId),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ProductForm
        categories={categories}
        units={units}
        canViewCost={hasPermission(auth.role, "product:view_cost")}
        initialBarcode={barcode?.trim() || undefined}
      />
    </AppShell>
  );
}
