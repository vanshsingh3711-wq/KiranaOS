import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { BarcodeLabelSheet } from "@/components/catalog/barcode-label-sheet";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";

export const dynamic = "force-dynamic";

export default async function ProductBarcodeLabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string }>;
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

  const { productId } = await searchParams;
  const productsData = await listProducts(
    auth.storeId,
    { isActive: "true", page: 1, pageSize: 100 },
    false,
  );

  const labelProducts = productsData.items.map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    mrp: p.mrp,
    sellingPrice: p.sellingPrice,
    baseUnitSymbol: p.baseUnit.symbol,
  }));

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <BarcodeLabelSheet
        products={labelProducts}
        storeName={auth.store.name}
        initialProductId={productId}
      />
    </AppShell>
  );
}
