import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty, roundMoney, roundQty, toDecimal } from "@/shared/decimal/money";
import { createPurchaseOrder } from "@/modules/purchases/po.service";

export const restockQuerySchema = z.object({
  leadDays: z.coerce.number().int().min(3).max(90).optional().default(14),
});

export const createRestockPoSchema = z.object({
  supplierId: z.string().uuid(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        unitId: z.string().uuid(),
        orderedQty: z
          .union([z.string(), z.number()])
          .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
          .refine((val) => /^\d+(\.\d{1,3})?$/.test(val) && Number(val) > 0, {
            message: "Quantity must be greater than zero",
          }),
        expectedUnitPrice: z
          .union([z.string(), z.number()])
          .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
          .refine((val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0, {
            message: "Expected unit price must be zero or positive",
          }),
      }),
    )
    .min(1, "Select at least one SKU to reorder")
    .max(200),
});

export interface RestockSuggestionItem {
  productId: string;
  name: string;
  sku: string;
  categoryName: string;
  baseUnitSymbol: string;
  purchaseUnitId: string;
  purchaseUnitSymbol: string;
  purchaseFactorToBase: string;
  onHandBaseQty: string;
  onOrderBaseQty: string;
  minStockLevel: string;
  sold30dBaseQty: string;
  dailyVelocityBase: string;
  daysOfCover: number | null;
  suggestedPurchaseQty: string;
  expectedUnitPrice: string;
  estimatedLineCost: string;
  urgency: "OUT_OF_STOCK" | "LOW_STOCK" | "VELOCITY_REORDER";
  preferredSupplierId: string | null;
  preferredSupplierName: string | null;
}

export interface SupplierRestockGroup {
  supplierId: string | null;
  supplierName: string;
  supplierPhone: string | null;
  totalEstimatedCost: string;
  items: RestockSuggestionItem[];
}

export interface ExpiringBatchTriageItem {
  batchId: string;
  productId: string;
  productName: string;
  sku: string;
  batchNumber: string;
  expiryDate: string;
  daysRemaining: number;
  remainingQty: string;
  baseUnitSymbol: string;
  estimatedValueAtRisk: string;
  severity: "EXPIRED" | "CRITICAL_7D" | "EXPIRING_SOON";
}

export interface SmartRestockingPlan {
  leadDays: number;
  expiryAlertDays: number;
  supplierGroups: SupplierRestockGroup[];
  unassignedItems: RestockSuggestionItem[];
  expiringBatches: ExpiringBatchTriageItem[];
  summary: {
    reorderSkuCount: number;
    supplierGroupCount: number;
    totalEstimatedPoSpend: string;
    expiredBatchCount: number;
    expiringSoonBatchCount: number;
    expiryValueAtRisk: string;
  };
}

export async function getSmartRestockingPlan(
  storeId: string,
  options?: { leadDays?: number },
): Promise<SmartRestockingPlan> {
  const leadDays = options?.leadDays ?? 14;
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { expiryAlertDays: true },
  });

  const expiryCutoff = new Date(
    now.getTime() + store.expiryAlertDays * 24 * 60 * 60 * 1000,
  );

  // Run sequentially to play nicely with PGlite / small connection pools
  const products = await prisma.product.findMany({
    where: { storeId, isActive: true },
    orderBy: [{ name: "asc" }],
    include: {
      category: { select: { name: true } },
      baseUnit: { select: { id: true, symbol: true } },
      defaultPurchaseUnit: { select: { id: true, symbol: true } },
      productUnits: { select: { unitId: true, factorToBase: true } },
      inventoryBalance: { select: { onHandQty: true, weightedAvgCost: true } },
    },
  });

  const suppliers = await prisma.supplier.findMany({
    where: { storeId, isActive: true },
    select: { id: true, name: true, phone: true },
  });
  const supplierMap = new Map(suppliers.map((s) => [s.id, s]));

  const recentSalesAgg = await prisma.saleItem.groupBy({
    by: ["productId"],
    where: {
      sale: {
        storeId,
        status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
        saleDate: { gte: thirtyDaysAgo },
      },
    },
    _sum: { baseQty: true, returnedBaseQty: true },
  });
  const sold30dMap = new Map<string, number>();
  for (const row of recentSalesAgg) {
    const sold = Number(row._sum.baseQty ?? 0) - Number(row._sum.returnedBaseQty ?? 0);
    if (sold > 0) sold30dMap.set(row.productId, sold);
  }

  const openPoItems = await prisma.purchaseOrderItem.findMany({
    where: {
      purchaseOrder: {
        storeId,
        status: { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] },
      },
    },
    select: {
      productId: true,
      unitId: true,
      orderedQty: true,
      receivedQty: true,
    },
  });

  const productFactorMap = new Map<string, Map<string, number>>();
  for (const p of products) {
    const m = new Map<string, number>();
    for (const pu of p.productUnits) {
      m.set(pu.unitId, Number(pu.factorToBase));
    }
    productFactorMap.set(p.id, m);
  }

  const onOrderBaseMap = new Map<string, number>();
  for (const poItem of openPoItems) {
    const remainingUnitQty = Number(poItem.orderedQty) - Number(poItem.receivedQty);
    if (remainingUnitQty <= 0) continue;
    const factor = productFactorMap.get(poItem.productId)?.get(poItem.unitId) ?? 1;
    const baseAdd = remainingUnitQty * factor;
    onOrderBaseMap.set(
      poItem.productId,
      (onOrderBaseMap.get(poItem.productId) ?? 0) + baseAdd,
    );
  }

  const suggestionsBySupplier = new Map<string, RestockSuggestionItem[]>();
  const unassignedItems: RestockSuggestionItem[] = [];
  let totalEstimatedSpend = toDecimal(0);
  let reorderSkuCount = 0;

  for (const p of products) {
    const onHand = Number(p.inventoryBalance?.onHandQty ?? 0);
    const minStock = Number(p.minStockLevel);
    const sold30d = sold30dMap.get(p.id) ?? 0;
    const dailyVelocity = sold30d / 30;
    const onOrderBase = onOrderBaseMap.get(p.id) ?? 0;

    const velocityTarget = dailyVelocity * leadDays;
    const targetBase = Math.max(minStock, velocityTarget);
    const projectedPosition = onHand + onOrderBase;
    const shortfallBase = targetBase - projectedPosition;

    const needsReorder = shortfallBase > 0 || (onHand <= 0 && minStock > 0 && onOrderBase === 0);
    if (!needsReorder) continue;

    const purchaseFactor =
      productFactorMap.get(p.id)?.get(p.defaultPurchaseUnitId) ?? 1;
    const safeFactor = purchaseFactor > 0 ? purchaseFactor : 1;
    const rawUnits = Math.max(shortfallBase, minStock > 0 ? 1 : 0) / safeFactor;
    const suggestedUnits = Math.max(1, Math.ceil(rawUnits));

    const unitCost =
      Number(p.purchasePrice) > 0
        ? toDecimal(p.purchasePrice)
        : roundMoney(toDecimal(p.inventoryBalance?.weightedAvgCost ?? 0).mul(safeFactor));
    const lineCost = roundMoney(unitCost.mul(suggestedUnits));

    const daysOfCover =
      dailyVelocity > 0 ? Math.max(0, Math.floor(onHand / dailyVelocity)) : null;

    const urgency: RestockSuggestionItem["urgency"] =
      onHand <= 0 ? "OUT_OF_STOCK" : onHand <= minStock ? "LOW_STOCK" : "VELOCITY_REORDER";

    const sup = p.preferredSupplierId ? supplierMap.get(p.preferredSupplierId) ?? null : null;

    const item: RestockSuggestionItem = {
      productId: p.id,
      name: p.name,
      sku: p.sku,
      categoryName: p.category.name,
      baseUnitSymbol: p.baseUnit.symbol,
      purchaseUnitId: p.defaultPurchaseUnitId,
      purchaseUnitSymbol: p.defaultPurchaseUnit.symbol,
      purchaseFactorToBase: safeFactor.toFixed(3),
      onHandBaseQty: formatFixedQty(roundQty(onHand)),
      onOrderBaseQty: formatFixedQty(roundQty(onOrderBase)),
      minStockLevel: formatFixedQty(p.minStockLevel),
      sold30dBaseQty: formatFixedQty(roundQty(sold30d)),
      dailyVelocityBase: dailyVelocity.toFixed(2),
      daysOfCover,
      suggestedPurchaseQty: String(suggestedUnits),
      expectedUnitPrice: formatFixedMoney(unitCost),
      estimatedLineCost: formatFixedMoney(lineCost),
      urgency,
      preferredSupplierId: sup?.id ?? null,
      preferredSupplierName: sup?.name ?? null,
    };

    reorderSkuCount += 1;
    totalEstimatedSpend = totalEstimatedSpend.plus(lineCost);

    if (sup) {
      const list = suggestionsBySupplier.get(sup.id) ?? [];
      list.push(item);
      suggestionsBySupplier.set(sup.id, list);
    } else {
      unassignedItems.push(item);
    }
  }

  const supplierGroups: SupplierRestockGroup[] = Array.from(suggestionsBySupplier.entries())
    .map(([supplierId, items]) => {
      const sup = supplierMap.get(supplierId)!;
      const totalCost = items.reduce(
        (acc, it) => acc.plus(toDecimal(it.estimatedLineCost)),
        toDecimal(0),
      );
      return {
        supplierId,
        supplierName: sup.name,
        supplierPhone: sup.phone,
        totalEstimatedCost: formatFixedMoney(roundMoney(totalCost)),
        items,
      };
    })
    .sort((a, b) => Number(b.totalEstimatedCost) - Number(a.totalEstimatedCost));

  const batches = await prisma.inventoryBatch.findMany({
    where: {
      storeId,
      remainingQty: { gt: 0 },
      expiryDate: { lte: expiryCutoff },
    },
    orderBy: [{ expiryDate: "asc" }],
    take: 100,
    include: {
      product: {
        select: {
          name: true,
          sku: true,
          baseUnit: { select: { symbol: true } },
        },
      },
    },
  });

  const todayMidnight = new Date(now.toISOString().slice(0, 10));
  let expiredBatchCount = 0;
  let expiringSoonBatchCount = 0;
  let expiryValueAtRisk = toDecimal(0);

  const expiringBatches: ExpiringBatchTriageItem[] = batches
    .filter((b) => b.expiryDate !== null)
    .map((b) => {
      const exp = b.expiryDate!;
      const daysRemaining = Math.ceil(
        (exp.getTime() - todayMidnight.getTime()) / (24 * 60 * 60 * 1000),
      );
      const valAtRisk = roundMoney(toDecimal(b.remainingQty).mul(toDecimal(b.unitCost)));
      expiryValueAtRisk = expiryValueAtRisk.plus(valAtRisk);

      let severity: ExpiringBatchTriageItem["severity"] = "EXPIRING_SOON";
      if (daysRemaining <= 0) {
        severity = "EXPIRED";
        expiredBatchCount += 1;
      } else if (daysRemaining <= 7) {
        severity = "CRITICAL_7D";
        expiringSoonBatchCount += 1;
      } else {
        expiringSoonBatchCount += 1;
      }

      return {
        batchId: b.id,
        productId: b.productId,
        productName: b.product.name,
        sku: b.product.sku,
        batchNumber: b.batchNumber,
        expiryDate: exp.toISOString().slice(0, 10),
        daysRemaining,
        remainingQty: formatFixedQty(b.remainingQty),
        baseUnitSymbol: b.product.baseUnit.symbol,
        estimatedValueAtRisk: formatFixedMoney(valAtRisk),
        severity,
      };
    });

  return {
    leadDays,
    expiryAlertDays: store.expiryAlertDays,
    supplierGroups,
    unassignedItems,
    expiringBatches,
    summary: {
      reorderSkuCount,
      supplierGroupCount: supplierGroups.length,
      totalEstimatedPoSpend: formatFixedMoney(roundMoney(totalEstimatedSpend)),
      expiredBatchCount,
      expiringSoonBatchCount,
      expiryValueAtRisk: formatFixedMoney(roundMoney(expiryValueAtRisk)),
    },
  };
}

export async function createDraftPoFromRestock(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: z.infer<typeof createRestockPoSchema>;
}) {
  return createPurchaseOrder({
    storeId: params.storeId,
    actorUserId: params.actorUserId,
    idempotencyKey: params.idempotencyKey,
    input: {
      supplierId: params.input.supplierId,
      expectedDate: null,
      status: "DRAFT",
      notes:
        params.input.notes?.trim() ||
        "Generated from Smart Restocking & Velocity Workbench",
      items: params.input.items,
    },
  });
}
