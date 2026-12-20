import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
import type {
  BalancesQuery,
  BatchesQuery,
  MovementsQuery,
} from "@/modules/inventory/inventory.schema";

export interface InventoryBalanceDto {
  productId: string;
  sku: string;
  name: string;
  brand: string | null;
  categoryId: string;
  categoryName: string;
  baseUnit: { id: string; code: string; symbol: string; name: string };
  onHandQty: string;
  minStockLevel: string;
  isLowStock: boolean;
  isOutOfStock: boolean;
  trackBatches: boolean;
  trackExpiry: boolean;
  isActive: boolean;
  lastMovementAt: string | null;
  weightedAvgCost?: string;
  inventoryAssetValue?: string;
}

export interface StockMovementDto {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  baseUnitSymbol: string;
  movementType: string;
  quantityDelta: string;
  balanceAfter: string;
  displayUnitSymbol: string | null;
  displayQty: string | null;
  conversionFactor: string | null;
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
  referenceType: string;
  referenceId: string;
  reason: string | null;
  actorName: string;
  createdAt: string;
  unitCost?: string;
  totalCost?: string;
}

export interface InventoryBatchDto {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
  baseUnitSymbol: string;
  batchNumber: string;
  expiryDate: string | null;
  expiryStatus: "EXPIRED" | "EXPIRING_SOON" | "OK" | "NO_EXPIRY";
  daysToExpiry: number | null;
  receivedAt: string;
  receivedQty: string;
  remainingQty: string;
  unitCost?: string;
}

export function getStoreTodayIsoDate(timeZone = "Asia/Kolkata", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function diffDaysBetweenIsoDates(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00.000Z`).getTime();
  const b = new Date(`${toIso}T00:00:00.000Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export async function listInventoryBalances(
  storeId: string,
  query: BalancesQuery,
  canViewCost: boolean,
) {
  const search = query.search?.trim();

  const where = {
    storeId,
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.isActive === "all" ? {} : { isActive: query.isActive === "true" }),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { brand: { contains: search, mode: "insensitive" as const } },
            { searchAliases: { contains: search, mode: "insensitive" as const } },
            { sku: { contains: search, mode: "insensitive" as const } },
            { barcode: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  // Query active products in scope and compute accurate low/out filters cleanly
  const rows = await prisma.product.findMany({
    where,
    include: {
      category: { select: { id: true, name: true } },
      baseUnit: { select: { id: true, code: true, symbol: true, name: true } },
      inventoryBalance: true,
    },
    orderBy: [{ name: "asc" }],
  });

  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalAssetValue = new KiranaDecimal(0);

  const mappedAll: InventoryBalanceDto[] = [];

  for (const row of rows) {
    const onHand = roundQty(row.inventoryBalance?.onHandQty ?? 0);
    const minLevel = roundQty(row.minStockLevel);
    const wac = toDecimal(row.inventoryBalance?.weightedAvgCost ?? 0);
    const assetVal = roundMoney(row.inventoryBalance?.inventoryAssetValue ?? 0);

    const isOutOfStock = onHand.lessThanOrEqualTo(0);
    const isLowStock =
      isOutOfStock || (minLevel.greaterThan(0) && onHand.lessThanOrEqualTo(minLevel));

    if (row.isActive) {
      if (isLowStock) lowStockCount += 1;
      if (isOutOfStock) outOfStockCount += 1;
      totalAssetValue = totalAssetValue.plus(assetVal);
    }

    if (query.lowStockOnly === "true" && !isLowStock) continue;
    if (query.zeroOrOutOnly === "true" && !isOutOfStock) continue;

    mappedAll.push({
      productId: row.id,
      sku: row.sku,
      name: row.name,
      brand: row.brand,
      categoryId: row.category.id,
      categoryName: row.category.name,
      baseUnit: row.baseUnit,
      onHandQty: formatFixedQty(onHand),
      minStockLevel: formatFixedQty(minLevel),
      isLowStock,
      isOutOfStock,
      trackBatches: row.trackBatches,
      trackExpiry: row.trackExpiry,
      isActive: row.isActive,
      lastMovementAt: row.inventoryBalance?.lastMovementAt
        ? row.inventoryBalance.lastMovementAt.toISOString()
        : null,
      ...(canViewCost
        ? {
            weightedAvgCost: formatFixedCost(wac),
            inventoryAssetValue: formatFixedMoney(assetVal),
          }
        : {}),
    });
  }

  const total = mappedAll.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const skip = (query.page - 1) * query.pageSize;
  const items = mappedAll.slice(skip, skip + query.pageSize);

  return {
    items,
    summary: {
      totalSkus: rows.length,
      lowStockCount,
      outOfStockCount,
      ...(canViewCost ? { totalAssetValue: formatFixedMoney(totalAssetValue) } : {}),
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages,
    },
  };
}

export async function listStockMovements(
  storeId: string,
  query: MovementsQuery,
  canViewCost: boolean,
) {
  const createdAtFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    createdAtFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    createdAtFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where = {
    storeId,
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.movementType ? { movementType: query.movementType } : {}),
    ...(createdAtFilter.gte || createdAtFilter.lte ? { createdAt: createdAtFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            baseUnit: { select: { symbol: true } },
          },
        },
        displayUnit: { select: { symbol: true } },
        batch: { select: { batchNumber: true, expiryDate: true } },
        actor: { select: { fullName: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  const items: StockMovementDto[] = rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    productName: row.product.name,
    productSku: row.product.sku,
    baseUnitSymbol: row.product.baseUnit.symbol,
    movementType: row.movementType,
    quantityDelta: formatFixedQty(row.quantityDelta),
    balanceAfter: formatFixedQty(row.balanceAfter),
    displayUnitSymbol: row.displayUnit?.symbol ?? null,
    displayQty: row.displayQty !== null ? formatFixedQty(row.displayQty) : null,
    conversionFactor:
      row.conversionFactor !== null ? toDecimal(row.conversionFactor).toFixed(6) : null,
    batchId: row.batchId,
    batchNumber: row.batch?.batchNumber ?? null,
    expiryDate: row.batch?.expiryDate ? row.batch.expiryDate.toISOString().slice(0, 10) : null,
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    reason: row.reason,
    actorName: row.actor.fullName,
    createdAt: row.createdAt.toISOString(),
    ...(canViewCost
      ? {
          unitCost: formatFixedCost(row.unitCost),
          totalCost: formatFixedMoney(row.totalCost),
        }
      : {}),
  }));

  return {
    items,
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function listInventoryBatches(
  storeId: string,
  query: BatchesQuery,
  canViewCost: boolean,
) {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { timezone: true, expiryAlertDays: true },
  });
  const timeZone = store?.timezone || "Asia/Kolkata";
  const alertDays = store?.expiryAlertDays ?? 30;
  const todayIso = getStoreTodayIsoDate(timeZone);
  const todayDateUtc = new Date(`${todayIso}T00:00:00.000Z`);

  const search = query.search?.trim();

  const expiryFilter: Record<string, unknown> = {};
  if (query.expiredOnly === "true") {
    expiryFilter.expiryDate = { lt: todayDateUtc };
  } else if (query.expiringWithinDays !== undefined) {
    const cutoffIso = addDaysToIsoDate(todayIso, query.expiringWithinDays);
    expiryFilter.expiryDate = {
      gte: todayDateUtc,
      lte: new Date(`${cutoffIso}T00:00:00.000Z`),
    };
  }

  const where = {
    storeId,
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.includeZero === "true" ? {} : { remainingQty: { gt: 0 } }),
    ...expiryFilter,
    ...(search
      ? {
          OR: [
            { batchNumber: { contains: search, mode: "insensitive" as const } },
            { product: { name: { contains: search, mode: "insensitive" as const } } },
            { product: { sku: { contains: search, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.inventoryBatch.count({ where }),
    prisma.inventoryBatch.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            baseUnit: { select: { symbol: true } },
          },
        },
      },
      orderBy: [{ expiryDate: "asc" }, { receivedAt: "asc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  const items: InventoryBatchDto[] = rows.map((row) => {
    const expiryIso = row.expiryDate ? row.expiryDate.toISOString().slice(0, 10) : null;
    let expiryStatus: InventoryBatchDto["expiryStatus"] = "NO_EXPIRY";
    let daysToExpiry: number | null = null;

    if (expiryIso) {
      daysToExpiry = diffDaysBetweenIsoDates(todayIso, expiryIso);
      if (daysToExpiry < 0) {
        expiryStatus = "EXPIRED";
      } else if (daysToExpiry <= alertDays) {
        expiryStatus = "EXPIRING_SOON";
      } else {
        expiryStatus = "OK";
      }
    }

    return {
      id: row.id,
      productId: row.productId,
      productName: row.product.name,
      productSku: row.product.sku,
      baseUnitSymbol: row.product.baseUnit.symbol,
      batchNumber: row.batchNumber,
      expiryDate: expiryIso,
      expiryStatus,
      daysToExpiry,
      receivedAt: row.receivedAt.toISOString(),
      receivedQty: formatFixedQty(row.receivedQty),
      remainingQty: formatFixedQty(row.remainingQty),
      ...(canViewCost ? { unitCost: formatFixedCost(row.unitCost) } : {}),
    };
  });

  return {
    items,
    todayIso,
    expiryAlertDays: alertDays,
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

/**
 * Verifies database invariants across StockMovement, InventoryBalance,
 * InventoryBatch, and General Ledger (Account 1300 + Trial Balance).
 */
export async function verifyInventoryIntegrity(
  db: Pick<
    DbTransactionClient,
    "product" | "inventoryBalance" | "inventoryBatch" | "stockMovement" | "account" | "journalLine"
  >,
  storeId: string,
) {
  const [balances, movementAggs, batchAggs, products, gl1300, journalTotals] = await Promise.all([
    db.inventoryBalance.findMany({
      where: { storeId },
      select: { productId: true, onHandQty: true, inventoryAssetValue: true },
    }),
    db.stockMovement.groupBy({
      by: ["productId"],
      where: { storeId },
      _sum: { quantityDelta: true, totalCost: true },
    }),
    db.inventoryBatch.groupBy({
      by: ["productId"],
      where: { storeId },
      _sum: { remainingQty: true },
    }),
    db.product.findMany({
      where: { storeId },
      select: { id: true, trackBatches: true, trackExpiry: true },
    }),
    getAccountBalance(db, storeId, "1300"),
    db.journalLine.aggregate({
      where: { journalEntry: { storeId } },
      _sum: { debitAmount: true, creditAmount: true },
    }),
  ]);

  const movementByProduct = new Map(
    movementAggs.map((m) => [
      m.productId,
      {
        qty: roundQty(m._sum.quantityDelta ?? 0),
        cost: roundMoney(m._sum.totalCost ?? 0),
      },
    ]),
  );

  const batchByProduct = new Map(
    batchAggs.map((b) => [b.productId, roundQty(b._sum.remainingQty ?? 0)]),
  );

  const productTracking = new Map(
    products.map((p) => [p.id, p.trackBatches || p.trackExpiry]),
  );

  const balanceVsLedgerMismatches: string[] = [];
  const batchMismatches: string[] = [];
  let sumInventoryAsset = new KiranaDecimal(0);

  for (const bal of balances) {
    const onHand = roundQty(bal.onHandQty);
    const assetVal = roundMoney(bal.inventoryAssetValue);
    sumInventoryAsset = sumInventoryAsset.plus(assetVal);

    const ledger = movementByProduct.get(bal.productId) ?? {
      qty: toDecimal(0),
      cost: toDecimal(0),
    };

    if (!onHand.equals(ledger.qty) || !assetVal.equals(ledger.cost)) {
      balanceVsLedgerMismatches.push(
        `product=${bal.productId} balQty=${onHand.toFixed(3)} ledgerQty=${ledger.qty.toFixed(3)} balVal=${assetVal.toFixed(2)} ledgerVal=${ledger.cost.toFixed(2)}`,
      );
    }

    if (productTracking.get(bal.productId)) {
      const batchQty = batchByProduct.get(bal.productId) ?? toDecimal(0);
      if (!onHand.equals(batchQty)) {
        batchMismatches.push(
          `product=${bal.productId} balQty=${onHand.toFixed(3)} batchQty=${batchQty.toFixed(3)}`,
        );
      }
    }
  }

  sumInventoryAsset = roundMoney(sumInventoryAsset);
  const glAssetBalance = gl1300.netBalance;
  const assetMatchesGl = sumInventoryAsset.equals(glAssetBalance);

  const totalDebit = roundMoney(journalTotals._sum.debitAmount ?? 0);
  const totalCredit = roundMoney(journalTotals._sum.creditAmount ?? 0);
  const trialBalanceZero = totalDebit.equals(totalCredit);

  const ok =
    balanceVsLedgerMismatches.length === 0 &&
    batchMismatches.length === 0 &&
    assetMatchesGl &&
    trialBalanceZero;

  return {
    ok,
    checks: {
      stockLedgerMatchesBalance: balanceVsLedgerMismatches.length === 0,
      batchesMatchBatchTrackedBalances: batchMismatches.length === 0,
      inventoryAssetMatchesGl1300: assetMatchesGl,
      glTrialBalanceZero: trialBalanceZero,
    },
    totals: {
      sumInventoryAsset: formatFixedMoney(sumInventoryAsset),
      glAccount1300Balance: formatFixedMoney(glAssetBalance),
      totalDebit: formatFixedMoney(totalDebit),
      totalCredit: formatFixedMoney(totalCredit),
    },
    mismatches: {
      balanceVsLedgerMismatches,
      batchMismatches,
    },
  };
}
