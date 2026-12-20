import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty } from "@/shared/decimal/money";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthContext } from "@/modules/auth/session";
import { listCustomers } from "@/modules/customers/customer.queries";
import { listExpenseCategories } from "@/modules/expenses/expense.service";
import { listVoiceHistory } from "@/modules/voice/executor";
import { listSuppliers } from "@/modules/suppliers/supplier.service";

export interface QuickEntryProduct {
  id: string;
  name: string;
  searchAliases?: string | null;
  brand: string | null;
  sku: string;
  barcode: string | null;
  sellingPrice: string;
  purchasePrice?: string;
  mrp: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  onHandQty: string;
  baseUnitSymbol: string;
  defaultSaleUnitId: string;
  defaultPurchaseUnitId: string;
  preferredSupplierId: string | null;
  trackBatches: boolean;
  trackExpiry: boolean;
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
  isLoose: boolean;
  units: Array<{
    unitId: string;
    symbol: string;
    name: string;
    factorToBase: string;
    unitSellingPrice: string | null;
  }>;
}

export interface QuickHeldBill {
  id: string;
  saleDate: string;
  customerId: string | null;
  customerName: string | null;
  grandTotal: string;
  items: Array<{
    productId: string;
    productName: string;
    unitId: string;
    unitQty: string;
    unitPrice: string;
    lineDiscountAmount: string;
  }>;
}

export interface QuickEntryWorkspaceData {
  store: {
    id: string;
    name: string;
    gstRegistrationType: "UNREGISTERED" | "COMPOSITION" | "REGULAR";
    allowNegativeStock: boolean;
  };
  permissions: {
    canSell: boolean;
    canVoidSale: boolean;
    canPurchase: boolean;
    canExpense: boolean;
    canCustomer: boolean;
    canAdjustInventory: boolean;
    canViewCost: boolean;
  };
  products: QuickEntryProduct[];
  topFavouriteIds: string[];
  recentProductIds: string[];
  customers: Array<{
    id: string;
    name: string;
    phone: string | null;
    creditLimit: string | null;
    currentBalance: string;
  }>;
  suppliers: Array<{ id: string; name: string; phone: string | null }>;
  expenseCategories: Array<{ id: string; code: string; name: string }>;
  recentVoiceHistory: Awaited<ReturnType<typeof listVoiceHistory>>;
  heldBills: QuickHeldBill[];
}

export async function getQuickEntryWorkspaceData(
  auth: AuthContext,
): Promise<QuickEntryWorkspaceData> {
  const canViewCost = hasPermission(auth.role, "product:view_cost");
  const canPurchase = hasPermission(auth.role, "purchase:write");
  const canExpense = hasPermission(auth.role, "expense:write");
  const canCustomer = hasPermission(auth.role, "customer:read_write");
  const canSell = hasPermission(auth.role, "pos:sell");

  const store = await prisma.store.findUniqueOrThrow({
    where: { id: auth.storeId },
    select: {
      id: true,
      name: true,
      gstRegistrationType: true,
      allowNegativeStock: true,
    },
  });

  const productRows = await prisma.product.findMany({
    where: { storeId: auth.storeId, isActive: true },
    orderBy: [{ name: "asc" }],
    take: 250,
    include: {
      baseUnit: { select: { symbol: true } },
      inventoryBalance: { select: { onHandQty: true } },
      productUnits: {
        include: { unit: { select: { symbol: true, name: true } } },
        orderBy: [{ isBase: "desc" }, { factorToBase: "asc" }],
      },
    },
  });

  // Top frequency products from last 30 days for default favourite shortcuts
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const topAgg = await prisma.saleItem.groupBy({
    by: ["productId"],
    where: {
      sale: {
        storeId: auth.storeId,
        status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
        saleDate: { gte: thirtyDaysAgo },
      },
    },
    _count: { productId: true },
    orderBy: { _count: { productId: "desc" } },
    take: 8,
  });

  const recentMovements = await prisma.stockMovement.findMany({
    where: { storeId: auth.storeId },
    orderBy: [{ createdAt: "desc" }],
    take: 30,
    select: { productId: true },
  });

  const activeSet = new Set(productRows.map((p) => p.id));
  const recentProductIds: string[] = [];
  for (const m of recentMovements) {
    if (activeSet.has(m.productId) && !recentProductIds.includes(m.productId)) {
      recentProductIds.push(m.productId);
      if (recentProductIds.length >= 8) break;
    }
  }

  const topFavouriteIds = topAgg
    .map((a) => a.productId)
    .filter((id) => activeSet.has(id));
  if (topFavouriteIds.length === 0) {
    for (const p of productRows.slice(0, 6)) {
      topFavouriteIds.push(p.id);
    }
  }

  const customers =
    canCustomer || canSell
      ? (await listCustomers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 })).items.map(
          (c) => ({
            id: c.id,
            name: c.name,
            phone: c.phone,
            creditLimit: c.creditLimit,
            currentBalance: c.currentBalance,
          }),
        )
      : [];

  const suppliers = canPurchase
    ? (await listSuppliers(auth.storeId, { isActive: "true", page: 1, pageSize: 100 })).items.map(
        (s) => ({
          id: s.id,
          name: s.name,
          phone: s.phone,
        }),
      )
    : [];

  const expenseCategories = canExpense
    ? (await listExpenseCategories(auth.storeId)).map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
      }))
    : [];

  const recentVoiceHistory = await listVoiceHistory(auth.storeId, 10);

  const heldRows = canSell
    ? await prisma.sale.findMany({
        where: { storeId: auth.storeId, status: "HELD" },
        include: {
          customer: { select: { name: true } },
          items: {
            include: { product: { select: { name: true } } },
          },
        },
        orderBy: [{ saleDate: "desc" }],
        take: 25,
      })
    : [];

  return {
    store,
    permissions: {
      canSell,
      canVoidSale: hasPermission(auth.role, "pos:void_sale"),
      canPurchase,
      canExpense,
      canCustomer,
      canAdjustInventory: hasPermission(auth.role, "inventory:adjust"),
      canViewCost,
    },
    products: productRows.map((p) => ({
      id: p.id,
      name: p.name,
      searchAliases: p.searchAliases,
      brand: p.brand,
      sku: p.sku,
      barcode: p.barcode,
      sellingPrice: p.sellingPrice.toFixed(2),
      ...(canViewCost ? { purchasePrice: p.purchasePrice.toFixed(2) } : {}),
      mrp: p.mrp.toFixed(2),
      taxMode: p.taxMode,
      gstRate: p.gstRate.toFixed(2),
      onHandQty: formatFixedQty(p.inventoryBalance?.onHandQty ?? 0),
      baseUnitSymbol: p.baseUnit.symbol,
      defaultSaleUnitId: p.defaultSaleUnitId,
      defaultPurchaseUnitId: p.defaultPurchaseUnitId,
      preferredSupplierId: p.preferredSupplierId,
      trackBatches: p.trackBatches,
      trackExpiry: p.trackExpiry,
      measurementType: p.measurementType,
      isLoose:
        p.isLoose ||
        p.measurementType === "MASS" ||
        p.measurementType === "VOLUME" ||
        ["kg", "g", "l", "ml"].includes(p.baseUnit.symbol.toLowerCase()),
      units: p.productUnits.map((u) => ({
        unitId: u.unitId,
        symbol: u.unit.symbol,
        name: u.unit.name,
        factorToBase: u.factorToBase.toFixed(6),
        unitSellingPrice: u.unitSellingPrice ? u.unitSellingPrice.toFixed(2) : null,
      })),
    })),
    topFavouriteIds,
    recentProductIds,
    customers,
    suppliers,
    expenseCategories,
    recentVoiceHistory,
    heldBills: heldRows.map((h) => ({
      id: h.id,
      saleDate: h.saleDate.toISOString(),
      customerId: h.customerId,
      customerName: h.customer?.name ?? null,
      grandTotal: formatFixedMoney(h.grandTotal),
      items: h.items.map((it) => ({
        productId: it.productId,
        productName: it.product.name,
        unitId: it.unitId,
        unitQty: formatFixedQty(it.unitQty),
        unitPrice: formatFixedMoney(it.unitPrice),
        lineDiscountAmount: formatFixedMoney(it.discountAmount),
      })),
    })),
  };
}
