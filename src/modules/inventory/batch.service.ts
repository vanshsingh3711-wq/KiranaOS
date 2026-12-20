import type Decimal from "decimal.js";
import type { DbTransactionClient } from "@/shared/db/prisma";
import { roundCost, roundQty, type DecimalInput } from "@/shared/decimal/money";
import { businessRuleError, notFoundError, validationError } from "@/shared/errors/domain-error";

export interface BatchDeductionSlice {
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: Date | null;
  qtyBase: Decimal;
}

interface LockedBatchRow {
  id: string;
  batchNumber: string;
  expiryDate: Date | null;
  remainingQty: Decimal.Value;
}

export function parseExpiryDateOrNull(raw: string | null | undefined): Date | null {
  if (!raw || raw.trim() === "") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw validationError("Expiry date must be in YYYY-MM-DD format");
  }
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw validationError("Invalid expiry date");
  }
  return parsed;
}

export async function createBatchForInward(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    productId: string;
    batchNumber: string;
    expiryDate: Date | null;
    qtyBase: DecimalInput;
    unitCostBase: DecimalInput;
    purchaseItemId?: string | null;
  },
) {
  const qty = roundQty(params.qtyBase);
  if (!qty.greaterThan(0)) {
    throw validationError("Batch received quantity must be greater than zero");
  }

  return tx.inventoryBatch.create({
    data: {
      storeId: params.storeId,
      productId: params.productId,
      batchNumber: params.batchNumber.trim(),
      expiryDate: params.expiryDate,
      purchaseItemId: params.purchaseItemId ?? null,
      receivedQty: qty,
      remainingQty: qty,
      unitCost: roundCost(params.unitCostBase),
    },
  });
}

/**
 * Deducts `qtyBase` across batches inside the active transaction:
 * - If `explicitBatchId` is supplied, locks and deducts strictly from that batch.
 * - Otherwise queries open batches (`remainingQty > 0`) in FEFO order (`expiryDate ASC NULLS LAST, receivedAt ASC`).
 * - If the product does NOT track batches/expiry and has no open batches, returns a single unbatched slice.
 * - If batches exist (or product tracks batches/expiry) and open batch stock < `qtyBase`:
 *   - Throws `INSUFFICIENT_BATCH_STOCK` when `requireBatchCoverage` is true or `allowNegativeStock` is false (when batches exist and don't cover).
 *   - If unbatched product had partial legacy batches and `allowNegativeStock` or unbatched remainder exists, leaves unbatched remainder only when `!trackBatches && !trackExpiry`.
 */
export async function lockAndDeductBatches(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    productId: string;
    productName: string;
    qtyBase: DecimalInput;
    trackBatches: boolean;
    trackExpiry: boolean;
    allowNegativeStock: boolean;
    explicitBatchId?: string | null;
  },
): Promise<BatchDeductionSlice[]> {
  const targetQty = roundQty(params.qtyBase);
  if (!targetQty.greaterThan(0)) {
    throw validationError("Deduction quantity must be greater than zero");
  }

  if (params.explicitBatchId) {
    const rows = await tx.$queryRaw<LockedBatchRow[]>`
      SELECT "id", "batchNumber", "expiryDate", "remainingQty"
      FROM "InventoryBatch"
      WHERE "id" = ${params.explicitBatchId}::uuid
        AND "storeId" = ${params.storeId}::uuid
        AND "productId" = ${params.productId}::uuid
      FOR UPDATE
    `;

    const batch = rows[0];
    if (!batch) {
      throw notFoundError("Selected inventory batch was not found for product");
    }

    const available = roundQty(batch.remainingQty);
    if (available.lessThan(targetQty)) {
      throw businessRuleError(
        "INSUFFICIENT_STOCK",
        `Batch "${batch.batchNumber}" for "${params.productName}" only has ${available.toFixed(3)} remaining, cannot deduct ${targetQty.toFixed(3)}`,
      );
    }

    const newRemaining = roundQty(available.minus(targetQty));
    await tx.inventoryBatch.update({
      where: { id: batch.id },
      data: { remainingQty: newRemaining },
    });

    return [
      {
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        qtyBase: targetQty,
      },
    ];
  }

  const openBatches = await tx.$queryRaw<LockedBatchRow[]>`
    SELECT "id", "batchNumber", "expiryDate", "remainingQty"
    FROM "InventoryBatch"
    WHERE "storeId" = ${params.storeId}::uuid
      AND "productId" = ${params.productId}::uuid
      AND "remainingQty" > 0
    ORDER BY "expiryDate" ASC NULLS LAST, "receivedAt" ASC, "id" ASC
    FOR UPDATE
  `;

  if (openBatches.length === 0) {
    if ((params.trackBatches || params.trackExpiry) && !params.allowNegativeStock) {
      throw businessRuleError(
        "INSUFFICIENT_STOCK",
        `No open inventory batches remain for "${params.productName}"`,
      );
    }
    return [
      {
        batchId: null,
        batchNumber: null,
        expiryDate: null,
        qtyBase: targetQty,
      },
    ];
  }

  let remainingToDeduct = targetQty;
  const slices: BatchDeductionSlice[] = [];

  for (const batch of openBatches) {
    if (remainingToDeduct.lessThanOrEqualTo(0)) {
      break;
    }
    const available = roundQty(batch.remainingQty);
    if (!available.greaterThan(0)) {
      continue;
    }

    const takeQty = available.greaterThanOrEqualTo(remainingToDeduct) ? remainingToDeduct : available;
    const newRemaining = roundQty(available.minus(takeQty));

    await tx.inventoryBatch.update({
      where: { id: batch.id },
      data: { remainingQty: newRemaining },
    });

    slices.push({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      qtyBase: roundQty(takeQty),
    });

    remainingToDeduct = roundQty(remainingToDeduct.minus(takeQty));
  }

  if (remainingToDeduct.greaterThan(0)) {
    if ((params.trackBatches || params.trackExpiry) && !params.allowNegativeStock) {
      throw businessRuleError(
        "INSUFFICIENT_STOCK",
        `Open batches for "${params.productName}" cannot cover ${targetQty.toFixed(3)} base units (short by ${remainingToDeduct.toFixed(3)})`,
      );
    }
    // Non-batch-tracked item with remaining unbatched stock (or allowNegativeStock enabled)
    slices.push({
      batchId: null,
      batchNumber: null,
      expiryDate: null,
      qtyBase: remainingToDeduct,
    });
  }

  return slices;
}
