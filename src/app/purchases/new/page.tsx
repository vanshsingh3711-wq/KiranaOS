import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import {
  PurchaseEntryForm,
  type PurchaseFormPoPrefill,
  type PurchaseFormProductOption,
} from "@/components/purchases/purchase-entry-form";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listProducts } from "@/modules/catalog/product.queries";
import { listSuppliers } from "@/modules/suppliers/supplier.service";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty, roundQty, toDecimal } from "@/shared/decimal/money";

export const dynamic = "force-dynamic";

export default async function NewPurchasePage({
  searchParams,
}: {
  searchParams: Promise<{ poId?: string }>;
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

  const { poId } = await searchParams;

  const [storeRecord, suppliersResult, productsResult] = await Promise.all([
    prisma.store.findUniqueOrThrow({
      where: { id: auth.storeId },
      select: { gstRegistrationType: true },
    }),
    listSuppliers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }),
    listProducts(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }, true),
  ]);

  let prefillPo: PurchaseFormPoPrefill | null = null;
  if (poId && /^[0-9a-f-]{36}$/i.test(poId)) {
    const po = await prisma.purchaseOrder.findFirst({
      where: {
        id: poId,
        storeId: auth.storeId,
        status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] },
      },
      include: { items: true },
    });

    if (po) {
      prefillPo = {
        id: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        items: po.items.map((it) => {
          const rem = roundQty(toDecimal(it.orderedQty).minus(toDecimal(it.receivedQty)));
          return {
            productId: it.productId,
            unitId: it.unitId,
            remainingQty: formatFixedQty(rem.greaterThan(0) ? rem : it.orderedQty),
            expectedUnitPrice: formatFixedMoney(it.expectedUnitPrice),
          };
        }),
      };
    }
  }

  const formProducts: PurchaseFormProductOption[] = productsResult.items.map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    gstRate: p.gstRate,
    purchasePrice: p.purchasePrice ?? "0.00",
    trackBatches: p.trackBatches,
    trackExpiry: p.trackExpiry,
    defaultPurchaseUnitId: p.defaultPurchaseUnit.id,
    units: p.units.map((u) => ({
      unitId: u.unitId,
      symbol: u.symbol,
      name: u.name,
      factorToBase: u.factorToBase,
    })),
  }));

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PurchaseEntryForm
        suppliers={suppliersResult.items.map((s) => ({ id: s.id, name: s.name }))}
        products={formProducts}
        gstRegistrationType={storeRecord.gstRegistrationType}
        prefillPo={prefillPo}
      />
    </AppShell>
  );
}
