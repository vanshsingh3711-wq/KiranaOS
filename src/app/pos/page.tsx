import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import {
  type HeldSaleSummary,
  PosCounter,
  type PosProductCatalogItem,
} from "@/components/pos/pos-counter";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCustomers } from "@/modules/customers/customer.service";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty } from "@/shared/decimal/money";

export const dynamic = "force-dynamic";

export default async function PosPage({
  searchParams,
}: {
  searchParams: Promise<{ resumeId?: string }>;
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

  const { resumeId } = await searchParams;

  const [storeRecord, productRows, customersResult, heldRows] = await Promise.all([
    prisma.store.findUniqueOrThrow({
      where: { id: auth.storeId },
      select: { gstRegistrationType: true, allowNegativeStock: true },
    }),
    prisma.product.findMany({
      where: { storeId: auth.storeId, isActive: true },
      include: {
        baseUnit: { select: { symbol: true } },
        inventoryBalance: { select: { onHandQty: true } },
        productUnits: {
          include: { unit: { select: { symbol: true, name: true } } },
          orderBy: [{ isBase: "desc" }, { factorToBase: "asc" }],
        },
      },
      orderBy: [{ name: "asc" }],
      take: 250,
    }),
    listCustomers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 }),
    prisma.sale.findMany({
      where: { storeId: auth.storeId, status: "HELD" },
      include: {
        customer: { select: { name: true } },
        items: true,
      },
      orderBy: [{ saleDate: "desc" }],
      take: 25,
    }),
  ]);

  const catalog: PosProductCatalogItem[] = productRows.map((p) => ({
    id: p.id,
    name: p.name,
    searchAliases: p.searchAliases,
    brand: p.brand,
    sku: p.sku,
    barcode: p.barcode,
    sellingPrice: p.sellingPrice.toFixed(2),
    mrp: p.mrp.toFixed(2),
    taxMode: p.taxMode,
    gstRate: p.gstRate.toFixed(2),
    onHandQty: formatFixedQty(p.inventoryBalance?.onHandQty ?? 0),
    baseUnitSymbol: p.baseUnit.symbol,
    defaultSaleUnitId: p.defaultSaleUnitId,
    units: p.productUnits.map((u) => ({
      unitId: u.unitId,
      symbol: u.unit.symbol,
      name: u.unit.name,
      factorToBase: u.factorToBase.toFixed(6),
      unitSellingPrice: u.unitSellingPrice ? u.unitSellingPrice.toFixed(2) : null,
    })),
  }));

  const heldSummaries: HeldSaleSummary[] = heldRows.map((h) => ({
    id: h.id,
    saleDate: h.saleDate.toISOString(),
    customerId: h.customerId,
    customerName: h.customer?.name ?? null,
    grandTotal: formatFixedMoney(h.grandTotal),
    items: h.items.map((it) => ({
      productId: it.productId,
      unitId: it.unitId,
      unitQty: formatFixedQty(it.unitQty),
      unitPrice: formatFixedMoney(it.unitPrice),
      lineDiscountAmount: formatFixedMoney(it.discountAmount),
    })),
  }));

  const initialResumeSale =
    resumeId ? heldSummaries.find((h) => h.id === resumeId) ?? null : null;

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <PosCounter
        products={catalog}
        initialCustomers={customersResult.items}
        initialHeldBills={heldSummaries}
        initialResumeSale={initialResumeSale}
        gstRegistrationType={storeRecord.gstRegistrationType}
        canOverrideCredit={hasPermission(auth.role, "customer:credit_override")}
        allowNegativeStock={storeRecord.allowNegativeStock}
      />
    </AppShell>
  );
}
