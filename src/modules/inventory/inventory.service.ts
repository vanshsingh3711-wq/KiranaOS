import { randomUUID } from "node:crypto";
import type { StockMovementType, StockReferenceType } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  allocateProportional,
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import { businessRuleError, notFoundError, validationError } from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { convertToBaseQty, roundConversionFactor } from "@/modules/catalog/units";
import {
  createBatchForInward,
  lockAndDeductBatches,
  parseExpiryDateOrNull,
} from "@/modules/inventory/batch.service";
import type {
  OpeningStockInput,
  StockAdjustmentInput,
} from "@/modules/inventory/inventory.schema";

interface LockedBalanceRow {
  id: string;
  onHandQty: Decimal.Value;
  reservedQty: Decimal.Value;
  weightedAvgCost: Decimal.Value;
  inventoryAssetValue: Decimal.Value;
  version: number;
}

export interface IncreaseStockParams {
  storeId: string;
  productId: string;
  movementType: StockMovementType;
  qtyBase: DecimalInput;
  unitCostBase: DecimalInput;
  totalCostOverride?: DecimalInput;
  displayUnitId?: string | null;
  displayQty?: DecimalInput | null;
  conversionFactor?: DecimalInput | null;
  referenceType: StockReferenceType;
  referenceId: string;
  reason?: string | null;
  actorUserId: string;
  batchNumber?: string | null;
  expiryDate?: Date | null;
  purchaseItemId?: string | null;
}

export interface DeductStockParams {
  storeId: string;
  productId: string;
  movementType: StockMovementType;
  qtyBase: DecimalInput;
  unitCostOverride?: DecimalInput;
  displayUnitId?: string | null;
  displayQty?: DecimalInput | null;
  conversionFactor?: DecimalInput | null;
  referenceType: StockReferenceType;
  referenceId: string;
  reason?: string | null;
  actorUserId: string;
  explicitBatchId?: string | null;
  /** True only when converting an existing online reservation into a final Sale inside the same tx. */
  ignoreReservedQty?: boolean;
}

export interface StockMutationResult {
  productId: string;
  movementIds: string[];
  batchIds: Array<string | null>;
  qtyDeltaBase: Decimal;
  balanceBeforeBase: Decimal;
  balanceAfterBase: Decimal;
  weightedAvgCostAfter: Decimal;
  assetValueBefore: Decimal;
  assetValueAfter: Decimal;
  totalCostDelta: Decimal;
}

/**
 * Ensures an InventoryBalance row exists for (storeId, productId) and acquires
 * an exclusive PostgreSQL row lock (`FOR UPDATE`) for serialized stock mutations.
 */
export async function lockAndEnsureInventoryBalance(
  tx: DbTransactionClient,
  storeId: string,
  productId: string,
): Promise<{
  id: string;
  onHandQty: Decimal;
  reservedQty: Decimal;
  availableQty: Decimal;
  weightedAvgCost: Decimal;
  inventoryAssetValue: Decimal;
  version: number;
}> {
  await tx.$executeRaw`
    INSERT INTO "InventoryBalance" (
      "id", "storeId", "productId", "onHandQty", "weightedAvgCost", "inventoryAssetValue", "version", "updatedAt"
    )
    VALUES (${randomUUID()}::uuid, ${storeId}::uuid, ${productId}::uuid, 0, 0, 0, 0, NOW())
    ON CONFLICT ("productId") DO NOTHING
  `;

  const rows = await tx.$queryRaw<LockedBalanceRow[]>`
    SELECT "id", "onHandQty", "reservedQty", "weightedAvgCost", "inventoryAssetValue", "version"
    FROM "InventoryBalance"
    WHERE "storeId" = ${storeId}::uuid
      AND "productId" = ${productId}::uuid
    FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw notFoundError("Inventory balance record not found for product");
  }

  const onHandQty = roundQty(row.onHandQty);
  const reservedQty = roundQty(row.reservedQty);

  return {
    id: row.id,
    onHandQty,
    reservedQty,
    availableQty: roundQty(onHandQty.minus(reservedQty)),
    weightedAvgCost: roundCost(row.weightedAvgCost),
    inventoryAssetValue: roundMoney(row.inventoryAssetValue),
    version: row.version,
  };
}

/**
 * Increases stock using Moving Weighted Average Cost and appends an immutable StockMovement row.
 */
export async function increaseStock(
  tx: DbTransactionClient,
  params: IncreaseStockParams,
): Promise<StockMutationResult> {
  const qtyBase = roundQty(params.qtyBase);
  if (!qtyBase.greaterThan(0)) {
    throw validationError("Inward quantity must be greater than zero");
  }

  const product = await tx.product.findFirst({
    where: { id: params.productId, storeId: params.storeId },
    select: {
      id: true,
      name: true,
      sku: true,
      trackBatches: true,
      trackExpiry: true,
    },
  });

  if (!product) {
    throw notFoundError("Product not found in this store");
  }

  const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, params.productId);

  const totalCostInward =
    params.totalCostOverride !== undefined
      ? roundMoney(params.totalCostOverride)
      : roundMoney(qtyBase.times(toDecimal(params.unitCostBase)));

  if (totalCostInward.isNegative()) {
    throw validationError("Inward cost cannot be negative");
  }

  const effectiveUnitCost =
    params.totalCostOverride !== undefined
      ? roundCost(totalCostInward.dividedBy(qtyBase))
      : roundCost(params.unitCostBase);

  const oldQty = balance.onHandQty;
  const oldValue = balance.inventoryAssetValue;
  const newQty = roundQty(oldQty.plus(qtyBase));

  let newValue: Decimal;
  let newWac: Decimal;

  if (newQty.lessThanOrEqualTo(0)) {
    newValue = roundMoney(oldValue.plus(totalCostInward));
    newWac = effectiveUnitCost;
  } else if (oldQty.lessThanOrEqualTo(0)) {
    // Crossing from <= 0 to positive stock: asset value starts cleanly from inward valuation
    newValue = roundMoney(oldValue.plus(totalCostInward));
    if (newValue.isNegative()) {
      newValue = toDecimal(0);
    }
    newWac = roundCost(newValue.dividedBy(newQty));
  } else {
    newValue = roundMoney(oldValue.plus(totalCostInward));
    newWac = roundCost(newValue.dividedBy(newQty));
  }

  let createdBatchId: string | null = null;
  const trimmedBatch = params.batchNumber?.trim() || null;
  if (product.trackBatches || product.trackExpiry || trimmedBatch || params.expiryDate) {
    const resolvedBatchNo = trimmedBatch ?? `AUTO-${product.sku}`;
    const batch = await createBatchForInward(tx, {
      storeId: params.storeId,
      productId: params.productId,
      batchNumber: resolvedBatchNo,
      expiryDate: params.expiryDate ?? null,
      qtyBase,
      unitCostBase: effectiveUnitCost,
      purchaseItemId: params.purchaseItemId ?? null,
    });
    createdBatchId = batch.id;
  }

  const now = new Date();
  const movement = await tx.stockMovement.create({
    data: {
      storeId: params.storeId,
      productId: params.productId,
      batchId: createdBatchId,
      movementType: params.movementType,
      quantityDelta: qtyBase,
      balanceAfter: newQty,
      unitCost: effectiveUnitCost,
      totalCost: totalCostInward,
      displayUnitId: params.displayUnitId ?? null,
      displayQty: params.displayQty !== undefined && params.displayQty !== null ? roundQty(params.displayQty) : null,
      conversionFactor:
        params.conversionFactor !== undefined && params.conversionFactor !== null
          ? roundConversionFactor(params.conversionFactor)
          : null,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      reason: params.reason ?? null,
      actorUserId: params.actorUserId,
      createdAt: now,
    },
    select: { id: true },
  });

  await tx.inventoryBalance.update({
    where: { id: balance.id },
    data: {
      onHandQty: newQty,
      weightedAvgCost: newWac,
      inventoryAssetValue: newValue,
      lastMovementAt: now,
      version: { increment: 1 },
    },
  });

  return {
    productId: params.productId,
    movementIds: [movement.id],
    batchIds: [createdBatchId],
    qtyDeltaBase: qtyBase,
    balanceBeforeBase: oldQty,
    balanceAfterBase: newQty,
    weightedAvgCostAfter: newWac,
    assetValueBefore: oldValue,
    assetValueAfter: newValue,
    totalCostDelta: totalCostInward,
  };
}

/**
 * Deducts stock atomically under row-level locks, depleting FEFO batches where applicable,
 * and zeroes remaining asset value when the final unit leaves stock.
 */
export async function deductStock(
  tx: DbTransactionClient,
  params: DeductStockParams,
): Promise<StockMutationResult> {
  const qtyBase = roundQty(params.qtyBase);
  if (!qtyBase.greaterThan(0)) {
    throw validationError("Deduction quantity must be greater than zero");
  }

  const [store, product] = await Promise.all([
    tx.store.findUnique({
      where: { id: params.storeId },
      select: { allowNegativeStock: true },
    }),
    tx.product.findFirst({
      where: { id: params.productId, storeId: params.storeId },
      select: {
        id: true,
        name: true,
        trackBatches: true,
        trackExpiry: true,
      },
    }),
  ]);

  if (!store) {
    throw notFoundError("Store not found");
  }
  if (!product) {
    throw notFoundError("Product not found in this store");
  }

  const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, params.productId);
  const oldQty = balance.onHandQty;
  const oldValue = balance.inventoryAssetValue;
  const currentWac = balance.weightedAvgCost;
  const availableQty = params.ignoreReservedQty ? oldQty : balance.availableQty;

  if (!store.allowNegativeStock && availableQty.lessThan(qtyBase)) {
    const displayAvail = availableQty.greaterThan(0) ? availableQty : toDecimal(0);
    const reservedNote =
      !params.ignoreReservedQty && balance.reservedQty.greaterThan(0)
        ? ` (${formatFixedQty(oldQty)} on hand, ${formatFixedQty(balance.reservedQty)} reserved for online orders)`
        : "";
    throw businessRuleError(
      "INSUFFICIENT_STOCK",
      `Insufficient stock for "${product.name}": available ${formatFixedQty(displayAvail)}${reservedNote}, requested ${formatFixedQty(qtyBase)}`,
    );
  }

  const slices = await lockAndDeductBatches(tx, {
    storeId: params.storeId,
    productId: params.productId,
    productName: product.name,
    qtyBase,
    trackBatches: product.trackBatches,
    trackExpiry: product.trackExpiry,
    allowNegativeStock: store.allowNegativeStock,
    explicitBatchId: params.explicitBatchId,
  });

  const newQty = roundQty(oldQty.minus(qtyBase));
  const unitCostUsed =
    params.unitCostOverride !== undefined ? roundCost(params.unitCostOverride) : currentWac;

  let totalOutwardCost: Decimal;
  let newValue: Decimal;
  let newWac: Decimal;

  if (newQty.equals(0)) {
    // Exact final-unit flush keeps SUM(StockMovement.totalCost) == 0.00
    totalOutwardCost = oldValue;
    newValue = toDecimal(0);
    newWac = toDecimal(0);
  } else if (newQty.lessThan(0)) {
    totalOutwardCost = roundMoney(qtyBase.times(unitCostUsed));
    newValue = roundMoney(oldValue.minus(totalOutwardCost));
    newWac = unitCostUsed;
  } else {
    const rawOutward = roundMoney(qtyBase.times(unitCostUsed));
    totalOutwardCost = rawOutward.greaterThan(oldValue) && !oldValue.isNegative()
      ? oldValue
      : rawOutward;
    newValue = roundMoney(oldValue.minus(totalOutwardCost));
    newWac = roundCost(newValue.dividedBy(newQty));
  }

  const allocatedCosts = allocateProportional(
    totalOutwardCost,
    slices.map((s) => s.qtyBase),
  );

  const now = new Date();
  let runningBalance = oldQty;
  const movementIds: string[] = [];
  const batchIds: Array<string | null> = [];

  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    const sliceCost = allocatedCosts[i];
    if (!slice || sliceCost === undefined) continue;

    runningBalance = roundQty(runningBalance.minus(slice.qtyBase));
    const sliceUnitCost = slice.qtyBase.greaterThan(0)
      ? roundCost(sliceCost.dividedBy(slice.qtyBase))
      : unitCostUsed;

    const created = await tx.stockMovement.create({
      data: {
        storeId: params.storeId,
        productId: params.productId,
        batchId: slice.batchId,
        movementType: params.movementType,
        quantityDelta: slice.qtyBase.negated(),
        balanceAfter: runningBalance,
        unitCost: sliceUnitCost,
        totalCost: sliceCost.negated(),
        displayUnitId:
          i === 0 && params.displayUnitId !== undefined ? params.displayUnitId : null,
        displayQty:
          i === 0 && params.displayQty !== undefined && params.displayQty !== null
            ? roundQty(params.displayQty).negated()
            : null,
        conversionFactor:
          i === 0 && params.conversionFactor !== undefined && params.conversionFactor !== null
            ? roundConversionFactor(params.conversionFactor)
            : null,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        reason: params.reason ?? null,
        actorUserId: params.actorUserId,
        createdAt: now,
      },
      select: { id: true },
    });

    movementIds.push(created.id);
    batchIds.push(slice.batchId);
  }

  await tx.inventoryBalance.update({
    where: { id: balance.id },
    data: {
      onHandQty: newQty,
      weightedAvgCost: newWac,
      inventoryAssetValue: newValue,
      lastMovementAt: now,
      version: { increment: 1 },
    },
  });

  return {
    productId: params.productId,
    movementIds,
    batchIds,
    qtyDeltaBase: qtyBase.negated(),
    balanceBeforeBase: oldQty,
    balanceAfterBase: newQty,
    weightedAvgCostAfter: newWac,
    assetValueBefore: oldValue,
    assetValueAfter: newValue,
    totalCostDelta: totalOutwardCost.negated(),
  };
}

async function resolveProductAndUnitFactor(
  tx: DbTransactionClient,
  storeId: string,
  productId: string,
  requestedUnitId?: string,
) {
  const product = await tx.product.findFirst({
    where: { id: productId, storeId },
    include: {
      baseUnit: { select: { id: true, code: true, symbol: true } },
      productUnits: {
        include: { unit: { select: { id: true, code: true, symbol: true } } },
      },
    },
  });

  if (!product) {
    throw notFoundError("Product not found in this store");
  }

  const targetUnitId = requestedUnitId ?? product.baseUnitId;
  const unitLink = product.productUnits.find((pu) => pu.unitId === targetUnitId);
  if (!unitLink) {
    throw validationError("Selected unit is not configured for this product");
  }

  return {
    product,
    unitId: targetUnitId,
    factorToBase: roundConversionFactor(unitLink.factorToBase),
  };
}

/**
 * Records opening stock for an existing product with idempotency, moving WAC initialization,
 * optional batch creation, and balanced GL entry (DR 1300 Inventory Asset / CR 3000 Owner Equity).
 */
export async function recordOpeningStock(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: OpeningStockInput;
  canViewCost: boolean;
  ipAddress?: string | null;
}) {
  const { storeId, actorUserId, idempotencyKey, input, canViewCost, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/inventory/opening-stock",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const { product, unitId, factorToBase } = await resolveProductAndUnitFactor(
          tx,
          storeId,
          input.productId,
          input.unitId,
        );

        const expiryDate = parseExpiryDateOrNull(input.expiryDate);
        if (product.trackBatches && !input.batchNumber?.trim()) {
          throw validationError("Batch number is required for batch-tracked products");
        }
        if (product.trackExpiry && !expiryDate) {
          throw validationError("Expiry date is required for expiry-tracked products");
        }

        const displayQty = roundQty(input.qty);
        const qtyBase = convertToBaseQty(displayQty, factorToBase);
        const unitCostPerBase = roundCost(toDecimal(input.unitCost).dividedBy(factorToBase));
        const referenceId = randomUUID();

        const result = await increaseStock(tx, {
          storeId,
          productId: product.id,
          movementType: "OPENING_STOCK",
          qtyBase,
          unitCostBase: unitCostPerBase,
          displayUnitId: unitId,
          displayQty,
          conversionFactor: factorToBase,
          referenceType: "OPENING",
          referenceId,
          reason: input.notes?.trim() || "Opening stock entry",
          actorUserId,
          batchNumber: input.batchNumber,
          expiryDate,
        });

        let journalEntryNumber: string | null = null;
        if (result.totalCostDelta.greaterThan(0)) {
          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "OPENING_STOCK",
            sourceId: referenceId,
            description: `Opening stock: ${product.name} (+${formatFixedQty(qtyBase)} base units)`,
            lines: [
              {
                accountCode: "1300",
                debitAmount: result.totalCostDelta,
                memo: `${product.sku} opening inventory`,
              },
              {
                accountCode: "3000",
                creditAmount: result.totalCostDelta,
                memo: `${product.sku} opening equity`,
              },
            ],
          });
          journalEntryNumber = jrn.entryNumber;
        }

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "STOCK_ADJUSTED",
          entityType: "Product",
          entityId: product.id,
          beforeJson: {
            onHandQty: formatFixedQty(result.balanceBeforeBase),
            inventoryAssetValue: formatFixedMoney(result.assetValueBefore),
          },
          afterJson: {
            movementType: "OPENING_STOCK",
            qtyDelta: formatFixedQty(result.qtyDeltaBase),
            onHandQty: formatFixedQty(result.balanceAfterBase),
            inventoryAssetValue: formatFixedMoney(result.assetValueAfter),
            journalEntryNumber,
          },
          reason: input.notes?.trim() || "Opening stock entry",
          ipAddress: ipAddress ?? null,
        });

        return {
          referenceId,
          productId: product.id,
          productName: product.name,
          movementIds: result.movementIds,
          batchIds: result.batchIds,
          qtyDeltaBase: formatFixedQty(result.qtyDeltaBase),
          balanceAfterBase: formatFixedQty(result.balanceAfterBase),
          ...(canViewCost
            ? {
                weightedAvgCostAfter: formatFixedCost(result.weightedAvgCostAfter),
                assetValueAfter: formatFixedMoney(result.assetValueAfter),
                totalCostDelta: formatFixedMoney(result.totalCostDelta),
              }
            : {}),
          journalEntryNumber,
        };
      },
    });
  });
}

/**
 * Records manual stock adjustments, damage write-offs, and expiry write-offs
 * with mandatory reason, AuditLog, and balanced GL posting against Account 6100.
 */
export async function recordStockAdjustment(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: StockAdjustmentInput;
  canViewCost: boolean;
  ipAddress?: string | null;
}) {
  const { storeId, actorUserId, idempotencyKey, input, canViewCost, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/inventory/adjustments",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const { product, unitId, factorToBase } = await resolveProductAndUnitFactor(
          tx,
          storeId,
          input.productId,
          input.unitId,
        );

        const displayQty = roundQty(input.qty);
        const qtyBase = convertToBaseQty(displayQty, factorToBase);
        const referenceId = randomUUID();
        const isInward = input.movementType === "ADJUSTMENT_IN";

        let result: StockMutationResult;

        if (isInward) {
          const expiryDate = parseExpiryDateOrNull(input.expiryDate);
          if (product.trackBatches && !input.batchNumber?.trim()) {
            throw validationError("Batch number is required for batch-tracked products");
          }
          if (product.trackExpiry && !expiryDate) {
            throw validationError("Expiry date is required for expiry-tracked products");
          }

          const existingBalance = await tx.inventoryBalance.findFirst({
            where: { storeId, productId: product.id },
            select: { weightedAvgCost: true },
          });

          const fallbackUnitCostBase =
            existingBalance && toDecimal(existingBalance.weightedAvgCost).greaterThan(0)
              ? roundCost(existingBalance.weightedAvgCost)
              : roundCost(toDecimal(product.purchasePrice).dividedBy(factorToBase));

          const unitCostBase =
            input.unitCost !== undefined
              ? roundCost(toDecimal(input.unitCost).dividedBy(factorToBase))
              : fallbackUnitCostBase;

          result = await increaseStock(tx, {
            storeId,
            productId: product.id,
            movementType: "ADJUSTMENT_IN",
            qtyBase,
            unitCostBase,
            displayUnitId: unitId,
            displayQty,
            conversionFactor: factorToBase,
            referenceType: "ADJUSTMENT",
            referenceId,
            reason: input.reason,
            actorUserId,
            batchNumber: input.batchNumber,
            expiryDate,
          });
        } else {
          result = await deductStock(tx, {
            storeId,
            productId: product.id,
            movementType: input.movementType,
            qtyBase,
            displayUnitId: unitId,
            displayQty,
            conversionFactor: factorToBase,
            referenceType: "ADJUSTMENT",
            referenceId,
            reason: input.reason,
            actorUserId,
            explicitBatchId: input.batchId ?? null,
          });
        }

        let journalEntryNumber: string | null = null;
        const absCost = result.totalCostDelta.abs();

        if (absCost.greaterThan(0)) {
          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "STOCK_ADJUSTMENT",
            sourceId: referenceId,
            description: `${input.movementType}: ${product.name} (${input.reason})`,
            lines: isInward
              ? [
                  {
                    accountCode: "1300",
                    debitAmount: absCost,
                    memo: `${product.sku} positive adjustment`,
                  },
                  {
                    accountCode: "6100",
                    creditAmount: absCost,
                    memo: `${product.sku} adjustment recovery`,
                  },
                ]
              : [
                  {
                    accountCode: "6100",
                    debitAmount: absCost,
                    memo: `${product.sku} ${input.movementType.toLowerCase()}`,
                  },
                  {
                    accountCode: "1300",
                    creditAmount: absCost,
                    memo: `${product.sku} inventory write-off`,
                  },
                ],
          });
          journalEntryNumber = jrn.entryNumber;
        }

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "STOCK_ADJUSTED",
          entityType: "Product",
          entityId: product.id,
          beforeJson: {
            onHandQty: formatFixedQty(result.balanceBeforeBase),
            inventoryAssetValue: formatFixedMoney(result.assetValueBefore),
          },
          afterJson: {
            movementType: input.movementType,
            qtyDelta: formatFixedQty(result.qtyDeltaBase),
            onHandQty: formatFixedQty(result.balanceAfterBase),
            inventoryAssetValue: formatFixedMoney(result.assetValueAfter),
            journalEntryNumber,
          },
          reason: input.reason,
          ipAddress: ipAddress ?? null,
        });

        return {
          referenceId,
          productId: product.id,
          productName: product.name,
          movementType: input.movementType,
          movementIds: result.movementIds,
          batchIds: result.batchIds,
          qtyDeltaBase: formatFixedQty(result.qtyDeltaBase),
          balanceAfterBase: formatFixedQty(result.balanceAfterBase),
          ...(canViewCost
            ? {
                weightedAvgCostAfter: formatFixedCost(result.weightedAvgCostAfter),
                assetValueAfter: formatFixedMoney(result.assetValueAfter),
                totalCostDelta: formatFixedMoney(result.totalCostDelta),
              }
            : {}),
          journalEntryNumber,
        };
      },
    });
  });
}
