import type Decimal from "decimal.js";
import { prisma } from "@/shared/db/prisma";
import {
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import {
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import {
  deductStock,
  increaseStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";
import type {
  CreateStockCountInput,
  SaveStockCountItemsInput,
  StockCountsQuery,
} from "@/modules/inventory/inventory.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";

export async function createStockCountSession(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateStockCountInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/inventory/stock-counts",
      payload: input,
      statusCode: 201,
      execute: async () => {
        if (input.scopeType === "CATEGORY" && input.categoryId) {
          const cat = await tx.category.findFirst({
            where: { id: input.categoryId, storeId },
            select: { id: true },
          });
          if (!cat) {
            throw validationError("Selected category was not found in this store");
          }
        }

        const uniqueProductIds = input.productIds ? Array.from(new Set(input.productIds)) : undefined;

        const products = await tx.product.findMany({
          where: {
            storeId,
            isActive: true,
            ...(input.scopeType === "CATEGORY" && input.categoryId
              ? { categoryId: input.categoryId }
              : {}),
            ...(input.scopeType === "CUSTOM" && uniqueProductIds
              ? { id: { in: uniqueProductIds } }
              : {}),
          },
          include: {
            inventoryBalance: { select: { onHandQty: true } },
          },
          orderBy: [{ name: "asc" }],
        });

        if (products.length === 0) {
          throw validationError("No active products match this stock count scope");
        }

        if (
          input.scopeType === "CUSTOM" &&
          uniqueProductIds &&
          products.length !== uniqueProductIds.length
        ) {
          throw validationError("One or more selected products were not found or inactive");
        }

        const countNumber = await nextDocumentNumber(tx, storeId, "STOCK_COUNT");

        const session = await tx.stockCountSession.create({
          data: {
            storeId,
            countNumber,
            scopeType: input.scopeType,
            categoryId: input.scopeType === "CATEGORY" ? (input.categoryId ?? null) : null,
            status: "DRAFT",
            createdByUserId: actorUserId,
            notes: input.notes?.trim() || null,
            items: {
              create: products.map((p) => ({
                productId: p.id,
                systemQtySnapshot: roundQty(p.inventoryBalance?.onHandQty ?? 0),
              })),
            },
          },
          select: {
            id: true,
            countNumber: true,
            scopeType: true,
            status: true,
            createdAt: true,
          },
        });

        return {
          id: session.id,
          countNumber: session.countNumber,
          scopeType: session.scopeType,
          status: session.status,
          itemCount: products.length,
          createdAt: session.createdAt.toISOString(),
        };
      },
    });
  });
}

export async function listStockCountSessions(storeId: string, query: StockCountsQuery) {
  const where = {
    storeId,
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.stockCountSession.count({ where }),
    prisma.stockCountSession.findMany({
      where,
      include: {
        category: { select: { id: true, name: true } },
        createdBy: { select: { fullName: true } },
        approvedBy: { select: { fullName: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      countNumber: r.countNumber,
      scopeType: r.scopeType,
      category: r.category,
      status: r.status,
      itemCount: r._count.items,
      createdByName: r.createdBy.fullName,
      approvedByName: r.approvedBy?.fullName ?? null,
      reconciledAt: r.reconciledAt ? r.reconciledAt.toISOString() : null,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getStockCountSession(
  storeId: string,
  sessionId: string,
  canViewCost: boolean,
) {
  const session = await prisma.stockCountSession.findFirst({
    where: { id: sessionId, storeId },
    include: {
      category: { select: { id: true, name: true } },
      createdBy: { select: { id: true, fullName: true } },
      approvedBy: { select: { id: true, fullName: true } },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              trackBatches: true,
              trackExpiry: true,
              baseUnit: { select: { symbol: true, name: true } },
              inventoryBalance: { select: { onHandQty: true, weightedAvgCost: true } },
            },
          },
        },
        orderBy: [{ product: { name: "asc" } }],
      },
    },
  });

  if (!session) {
    throw notFoundError("Stock count session not found");
  }

  return {
    id: session.id,
    countNumber: session.countNumber,
    scopeType: session.scopeType,
    category: session.category,
    status: session.status,
    createdBy: session.createdBy,
    approvedBy: session.approvedBy,
    reconciledAt: session.reconciledAt ? session.reconciledAt.toISOString() : null,
    notes: session.notes,
    createdAt: session.createdAt.toISOString(),
    items: session.items.map((item) => {
      const liveQty = roundQty(item.product.inventoryBalance?.onHandQty ?? 0);
      const snapshotQty = roundQty(item.systemQtySnapshot);
      const counted = item.countedQty !== null ? roundQty(item.countedQty) : null;
      const liveExpectedDelta =
        session.status === "RECONCILED"
          ? item.varianceQty !== null
            ? roundQty(item.varianceQty)
            : null
          : counted !== null
            ? roundQty(counted.minus(liveQty))
            : null;

      return {
        id: item.id,
        productId: item.productId,
        sku: item.product.sku,
        productName: item.product.name,
        baseUnitSymbol: item.product.baseUnit.symbol,
        trackBatches: item.product.trackBatches,
        trackExpiry: item.product.trackExpiry,
        systemQtySnapshot: formatFixedQty(snapshotQty),
        liveOnHandQty: formatFixedQty(liveQty),
        countedQty: counted !== null ? formatFixedQty(counted) : null,
        varianceQty:
          liveExpectedDelta !== null ? formatFixedQty(liveExpectedDelta) : null,
        ...(canViewCost
          ? {
              unitCost:
                item.unitCostAtReconcile !== null
                  ? formatFixedCost(item.unitCostAtReconcile)
                  : formatFixedCost(item.product.inventoryBalance?.weightedAvgCost ?? 0),
            }
          : {}),
        notes: item.notes,
      };
    }),
  };
}

export async function saveStockCountItems(params: {
  storeId: string;
  sessionId: string;
  input: SaveStockCountItemsInput;
}) {
  const { storeId, sessionId, input } = params;

  return prisma.$transaction(async (tx) => {
    const session = await tx.stockCountSession.findFirst({
      where: { id: sessionId, storeId },
      include: { items: true },
    });

    if (!session) {
      throw notFoundError("Stock count session not found");
    }

    if (session.status === "RECONCILED" || session.status === "CANCELLED") {
      throw conflictError(
        "CONFLICT",
        `Stock count ${session.countNumber} is already ${session.status} and cannot be edited`,
      );
    }

    const itemByProduct = new Map(session.items.map((it) => [it.productId, it]));

    for (const entry of input.items) {
      const existing = itemByProduct.get(entry.productId);
      if (!existing) {
        throw validationError(
          `Product ${entry.productId} is not part of stock count ${session.countNumber}`,
        );
      }

      const countedQty = entry.countedQty !== null ? roundQty(entry.countedQty) : null;
      const varianceQty =
        countedQty !== null ? roundQty(countedQty.minus(roundQty(existing.systemQtySnapshot))) : null;

      await tx.stockCountItem.update({
        where: { id: existing.id },
        data: {
          countedQty,
          varianceQty,
          notes: entry.notes !== undefined ? (entry.notes?.trim() || null) : existing.notes,
        },
      });
    }

    if (session.status === "DRAFT") {
      await tx.stockCountSession.update({
        where: { id: session.id },
        data: { status: "IN_PROGRESS" },
      });
    }

    return {
      sessionId: session.id,
      countNumber: session.countNumber,
      updatedCount: input.items.length,
    };
  });
}

/**
 * Reconciles and approves a stock count session inside a single atomic transaction:
 * - Locks target InventoryBalance rows in ascending productId order to avoid deadlocks.
 * - Computes delta against LIVE `onHandQty` (not stale snapshot) so concurrent sales during
 *   counting are never overwritten.
 * - Appends STOCK_COUNT_GAIN / STOCK_COUNT_LOSS movements, posts balanced GL journal (1300 <-> 6100),
 *   and records AuditLog(STOCK_COUNT_APPROVED).
 */
export async function approveStockCountSession(params: {
  storeId: string;
  sessionId: string;
  actorUserId: string;
  idempotencyKey: string;
  notes?: string | null;
  canViewCost: boolean;
  ipAddress?: string | null;
}) {
  const { storeId, sessionId, actorUserId, idempotencyKey, notes, canViewCost, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/inventory/stock-counts/${sessionId}/approve`,
      payload: { sessionId, notes: notes ?? null },
      statusCode: 200,
      execute: async () => {
        const session = await tx.stockCountSession.findFirst({
          where: { id: sessionId, storeId },
          include: {
            items: {
              include: {
                product: {
                  select: {
                    id: true,
                    sku: true,
                    name: true,
                    purchasePrice: true,
                    defaultPurchaseUnitId: true,
                    baseUnitId: true,
                    productUnits: {
                      select: { unitId: true, factorToBase: true },
                    },
                  },
                },
              },
            },
          },
        });

        if (!session) {
          throw notFoundError("Stock count session not found");
        }

        if (session.status === "RECONCILED" || session.status === "CANCELLED") {
          throw conflictError(
            "CONFLICT",
            `Stock count ${session.countNumber} is already ${session.status}`,
          );
        }

        const countedItems = session.items
          .filter((item) => item.countedQty !== null)
          .sort((a, b) => a.productId.localeCompare(b.productId));

        if (countedItems.length === 0) {
          throw validationError("Enter counted quantities for at least one item before approving");
        }

        // Pre-lock all target inventory balances in ascending productId order
        for (const item of countedItems) {
          await lockAndEnsureInventoryBalance(tx, storeId, item.productId);
        }

        let netAssetCostDelta = new KiranaDecimal(0);
        let gainCount = 0;
        let lossCount = 0;
        let unchangedCount = 0;

        for (const item of countedItems) {
          const counted = roundQty(item.countedQty as Decimal.Value);
          const lockedBalance = await lockAndEnsureInventoryBalance(tx, storeId, item.productId);
          const liveQty = lockedBalance.onHandQty;
          const delta = roundQty(counted.minus(liveQty));

          if (delta.isZero()) {
            unchangedCount += 1;
            await tx.stockCountItem.update({
              where: { id: item.id },
              data: {
                varianceQty: toDecimal(0),
                unitCostAtReconcile: lockedBalance.weightedAvgCost,
              },
            });
            continue;
          }

          if (delta.greaterThan(0)) {
            gainCount += 1;
            const purchaseUnitRow = item.product.productUnits.find(
              (pu) => pu.unitId === item.product.defaultPurchaseUnitId,
            );
            const purchaseFactor = purchaseUnitRow
              ? toDecimal(purchaseUnitRow.factorToBase)
              : toDecimal(1);

            const unitCostBase = lockedBalance.weightedAvgCost.greaterThan(0)
              ? lockedBalance.weightedAvgCost
              : roundCost(toDecimal(item.product.purchasePrice).dividedBy(purchaseFactor));

            const res = await increaseStock(tx, {
              storeId,
              productId: item.productId,
              movementType: "STOCK_COUNT_GAIN",
              qtyBase: delta,
              unitCostBase,
              referenceType: "STOCK_COUNT",
              referenceId: session.id,
              reason: `Stock count ${session.countNumber} gain`,
              actorUserId,
              batchNumber: `CNT-${session.countNumber}`,
            });

            netAssetCostDelta = roundMoney(netAssetCostDelta.plus(res.totalCostDelta));
            await tx.stockCountItem.update({
              where: { id: item.id },
              data: {
                varianceQty: delta,
                unitCostAtReconcile: res.weightedAvgCostAfter,
              },
            });
          } else {
            lossCount += 1;
            const absLoss = delta.abs();
            const res = await deductStock(tx, {
              storeId,
              productId: item.productId,
              movementType: "STOCK_COUNT_LOSS",
              qtyBase: absLoss,
              referenceType: "STOCK_COUNT",
              referenceId: session.id,
              reason: `Stock count ${session.countNumber} shrinkage loss`,
              actorUserId,
            });

            netAssetCostDelta = roundMoney(netAssetCostDelta.plus(res.totalCostDelta));
            await tx.stockCountItem.update({
              where: { id: item.id },
              data: {
                varianceQty: delta,
                unitCostAtReconcile: lockedBalance.weightedAvgCost,
              },
            });
          }
        }

        let journalEntryNumber: string | null = null;
        if (!netAssetCostDelta.isZero()) {
          const absAmount = netAssetCostDelta.abs();
          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "STOCK_COUNT",
            sourceId: session.id,
            description: `Stock count reconciliation ${session.countNumber}`,
            lines: netAssetCostDelta.greaterThan(0)
              ? [
                  {
                    accountCode: "1300",
                    debitAmount: absAmount,
                    memo: `${session.countNumber} net stock count gain`,
                  },
                  {
                    accountCode: "6100",
                    creditAmount: absAmount,
                    memo: `${session.countNumber} net variance credit`,
                  },
                ]
              : [
                  {
                    accountCode: "6100",
                    debitAmount: absAmount,
                    memo: `${session.countNumber} net stock shrinkage`,
                  },
                  {
                    accountCode: "1300",
                    creditAmount: absAmount,
                    memo: `${session.countNumber} net inventory reduction`,
                  },
                ],
          });
          journalEntryNumber = jrn.entryNumber;
        }

        const reconciledAt = new Date();
        await tx.stockCountSession.update({
          where: { id: session.id },
          data: {
            status: "RECONCILED",
            approvedByUserId: actorUserId,
            reconciledAt,
            ...(notes?.trim() ? { notes: notes.trim() } : {}),
          },
        });

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "STOCK_COUNT_APPROVED",
          entityType: "StockCountSession",
          entityId: session.id,
          beforeJson: { status: session.status, countNumber: session.countNumber },
          afterJson: {
            status: "RECONCILED",
            gainCount,
            lossCount,
            unchangedCount,
            netAssetCostDelta: formatFixedMoney(netAssetCostDelta),
            journalEntryNumber,
          },
          reason: notes?.trim() || `Approved stock count ${session.countNumber}`,
          ipAddress: ipAddress ?? null,
        });

        return {
          id: session.id,
          countNumber: session.countNumber,
          status: "RECONCILED" as const,
          reconciledAt: reconciledAt.toISOString(),
          summary: {
            countedItems: countedItems.length,
            gainCount,
            lossCount,
            unchangedCount,
            ...(canViewCost ? { netAssetCostDelta: formatFixedMoney(netAssetCostDelta) } : {}),
            journalEntryNumber,
          },
        };
      },
    });
  });
}
