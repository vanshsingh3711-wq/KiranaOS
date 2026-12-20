import type { InventoryReservationStatus } from "@prisma/client";
import type Decimal from "decimal.js";
import { lockAndEnsureInventoryBalance } from "@/modules/inventory/inventory.service";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { withTenantTx } from "@/shared/db/tenant-tx";
import { formatFixedQty, roundQty, toDecimal } from "@/shared/decimal/money";
import { businessRuleError } from "@/shared/errors/domain-error";

export interface ReserveStockItemInput {
  productId: string;
  productName: string;
  qtyBase: Decimal.Value;
}

/**
 * Atomically reserves stock for an online order inside an active transaction:
 * - Aggregates duplicate product lines into a single reservation quantity per product
 * - Acquires InventoryBalance row locks (`FOR UPDATE`) in ascending productId order to prevent deadlocks
 * - Enforces `onHandQty - reservedQty >= reqBaseQty` (never oversells online)
 * - Increments `InventoryBalance.reservedQty` and inserts ACTIVE `InventoryReservation` records
 */
export async function reserveStockForOrderInTx(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    storeId: string;
    orderId: string;
    expiresAt: Date;
    items: ReadonlyArray<ReserveStockItemInput>;
  },
): Promise<Array<{ reservationId: string; productId: string; reservedBaseQty: string }>> {
  const aggregated = new Map<string, { productName: string; qtyBase: Decimal }>();

  for (const item of params.items) {
    const qty = roundQty(item.qtyBase);
    if (!qty.greaterThan(0)) continue;
    const prev = aggregated.get(item.productId);
    if (prev) {
      prev.qtyBase = roundQty(prev.qtyBase.plus(qty));
    } else {
      aggregated.set(item.productId, { productName: item.productName, qtyBase: qty });
    }
  }

  // Always lock InventoryBalance rows in strict ascending productId order to avoid deadlocks
  const sortedProductIds = [...aggregated.keys()].sort((a, b) => a.localeCompare(b));
  const createdReservations: Array<{
    reservationId: string;
    productId: string;
    reservedBaseQty: string;
  }> = [];

  for (const productId of sortedProductIds) {
    const entry = aggregated.get(productId)!;
    const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, productId);

    if (balance.availableQty.lessThan(entry.qtyBase)) {
      const avail = balance.availableQty.greaterThan(0) ? balance.availableQty : toDecimal(0);
      throw businessRuleError(
        "INSUFFICIENT_STOCK",
        `Only ${formatFixedQty(avail)} base unit(s) available for "${entry.productName}"`,
        {
          productId,
          availableBaseQty: formatFixedQty(avail),
          requestedBaseQty: formatFixedQty(entry.qtyBase),
        },
      );
    }

    const nextReserved = roundQty(balance.reservedQty.plus(entry.qtyBase));
    await tx.inventoryBalance.update({
      where: { id: balance.id },
      data: {
        reservedQty: nextReserved,
      },
    });

    const row = await tx.inventoryReservation.create({
      data: {
        tenantId: params.tenantId,
        storeId: params.storeId,
        orderId: params.orderId,
        productId,
        reservedBaseQty: entry.qtyBase,
        status: "ACTIVE",
        expiresAt: params.expiresAt,
      },
      select: { id: true, productId: true, reservedBaseQty: true },
    });

    createdReservations.push({
      reservationId: row.id,
      productId: row.productId,
      reservedBaseQty: formatFixedQty(row.reservedBaseQty),
    });
  }

  return createdReservations;
}

/**
 * Releases all ACTIVE `InventoryReservation` rows for a given order, decrementing
 * `InventoryBalance.reservedQty` under ascending `productId` row locks without touching `onHandQty`.
 */
export async function releaseOrderReservationsInTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    orderId: string;
    nextStatus: Extract<InventoryReservationStatus, "RELEASED" | "EXPIRED">;
    releasedAt?: Date;
  },
): Promise<{ releasedCount: number; productIds: string[] }> {
  const activeReservations = await tx.inventoryReservation.findMany({
    where: {
      storeId: params.storeId,
      orderId: params.orderId,
      status: "ACTIVE",
    },
    orderBy: { productId: "asc" },
    select: { id: true, productId: true, reservedBaseQty: true },
  });

  if (activeReservations.length === 0) {
    return { releasedCount: 0, productIds: [] };
  }

  const byProduct = new Map<string, Decimal>();
  for (const res of activeReservations) {
    const qty = roundQty(res.reservedBaseQty);
    byProduct.set(res.productId, roundQty((byProduct.get(res.productId) ?? toDecimal(0)).plus(qty)));
  }

  const sortedProductIds = [...byProduct.keys()].sort((a, b) => a.localeCompare(b));
  for (const productId of sortedProductIds) {
    const releaseQty = byProduct.get(productId)!;
    const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, productId);
    const nextReserved = roundQty(balance.reservedQty.minus(releaseQty));
    await tx.inventoryBalance.update({
      where: { id: balance.id },
      data: {
        reservedQty: nextReserved.greaterThan(0) ? nextReserved : toDecimal(0),
      },
    });
  }

  const releasedAt = params.releasedAt ?? new Date();
  await tx.inventoryReservation.updateMany({
    where: {
      id: { in: activeReservations.map((r) => r.id) },
      status: "ACTIVE",
    },
    data: {
      status: params.nextStatus,
      releasedAt,
    },
  });

  return {
    releasedCount: activeReservations.length,
    productIds: sortedProductIds,
  };
}

/**
 * Consumes ACTIVE `InventoryReservation` holds immediately before creating the single final `Sale`
 * in the same transaction: decrements `InventoryBalance.reservedQty` and transitions holds to `CONSUMED`
 * (never touching `onHandQty`, which `finalizeSaleInTx` -> `deductStock` deducts once).
 */
export async function consumeOrderReservationsInTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    orderId: string;
    consumedAt?: Date;
  },
): Promise<{ consumedCount: number; productIds: string[] }> {
  const activeReservations = await tx.inventoryReservation.findMany({
    where: {
      storeId: params.storeId,
      orderId: params.orderId,
      status: "ACTIVE",
    },
    orderBy: { productId: "asc" },
    select: { id: true, productId: true, reservedBaseQty: true },
  });

  if (activeReservations.length === 0) {
    return { consumedCount: 0, productIds: [] };
  }

  const byProduct = new Map<string, Decimal>();
  for (const res of activeReservations) {
    const qty = roundQty(res.reservedBaseQty);
    byProduct.set(res.productId, roundQty((byProduct.get(res.productId) ?? toDecimal(0)).plus(qty)));
  }

  const sortedProductIds = [...byProduct.keys()].sort((a, b) => a.localeCompare(b));
  for (const productId of sortedProductIds) {
    const consumeQty = byProduct.get(productId)!;
    const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, productId);
    const nextReserved = roundQty(balance.reservedQty.minus(consumeQty));
    await tx.inventoryBalance.update({
      where: { id: balance.id },
      data: {
        reservedQty: nextReserved.greaterThan(0) ? nextReserved : toDecimal(0),
      },
    });
  }

  const consumedAt = params.consumedAt ?? new Date();
  await tx.inventoryReservation.updateMany({
    where: {
      id: { in: activeReservations.map((r) => r.id) },
      status: "ACTIVE",
    },
    data: {
      status: "CONSUMED",
      releasedAt: consumedAt,
    },
  });

  return {
    consumedCount: activeReservations.length,
    productIds: sortedProductIds,
  };
}

/**
 * Extends the hold window of ACTIVE reservations once an order is accepted by the merchant.
 */
export async function extendOrderReservationsInTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    orderId: string;
    expiresAt: Date;
  },
): Promise<number> {
  const res = await tx.inventoryReservation.updateMany({
    where: {
      storeId: params.storeId,
      orderId: params.orderId,
      status: "ACTIVE",
    },
    data: {
      expiresAt: params.expiresAt,
    },
  });
  return res.count;
}

/**
 * Atomically reconciles an order's ACTIVE reservations against an updated item set
 * (e.g., merchant actual weighed grams, substitutions, or out-of-stock removals),
 * acquiring InventoryBalance `FOR UPDATE` row locks in ascending productId order.
 */
export async function replaceOrderReservationsInTx(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    storeId: string;
    orderId: string;
    expiresAt: Date;
    targetItems: ReadonlyArray<ReserveStockItemInput>;
  },
): Promise<void> {
  const currentRows = await tx.inventoryReservation.findMany({
    where: {
      storeId: params.storeId,
      orderId: params.orderId,
      status: "ACTIVE",
    },
    orderBy: { productId: "asc" },
    select: { id: true, productId: true, reservedBaseQty: true },
  });

  const currentByProd = new Map<string, { qty: Decimal; ids: string[] }>();
  for (const r of currentRows) {
    const qty = roundQty(r.reservedBaseQty);
    const prev = currentByProd.get(r.productId);
    if (prev) {
      prev.qty = roundQty(prev.qty.plus(qty));
      prev.ids.push(r.id);
    } else {
      currentByProd.set(r.productId, { qty, ids: [r.id] });
    }
  }

  const targetByProd = new Map<string, { qty: Decimal; productName: string }>();
  for (const item of params.targetItems) {
    const qty = roundQty(item.qtyBase);
    if (!qty.greaterThan(0)) continue;
    const prev = targetByProd.get(item.productId);
    if (prev) {
      prev.qty = roundQty(prev.qty.plus(qty));
    } else {
      targetByProd.set(item.productId, { qty, productName: item.productName });
    }
  }

  const unionProductIds = Array.from(
    new Set([...currentByProd.keys(), ...targetByProd.keys()]),
  ).sort((a, b) => a.localeCompare(b));

  const now = new Date();

  for (const productId of unionProductIds) {
    const cur = currentByProd.get(productId);
    const tgt = targetByProd.get(productId);
    const oldQty = cur?.qty ?? toDecimal(0);
    const newQty = tgt?.qty ?? toDecimal(0);
    const delta = roundQty(newQty.minus(oldQty));

    if (!delta.isZero()) {
      const balance = await lockAndEnsureInventoryBalance(tx, params.storeId, productId);
      if (delta.greaterThan(0) && balance.availableQty.lessThan(delta)) {
        const avail = balance.availableQty.greaterThan(0) ? balance.availableQty : toDecimal(0);
        throw businessRuleError(
          "INSUFFICIENT_STOCK",
          `Only ${formatFixedQty(avail)} additional base unit(s) available for "${tgt?.productName ?? "product"}"`,
          { productId },
        );
      }

      const nextReserved = roundQty(balance.reservedQty.plus(delta));
      await tx.inventoryBalance.update({
        where: { id: balance.id },
        data: {
          reservedQty: nextReserved.greaterThan(0) ? nextReserved : toDecimal(0),
        },
      });
    }

    if (cur && cur.ids.length > 0) {
      if (newQty.isZero()) {
        await tx.inventoryReservation.updateMany({
          where: { id: { in: cur.ids }, status: "ACTIVE" },
          data: { status: "RELEASED", releasedAt: now },
        });
      } else {
        const [keepId, ...extraIds] = cur.ids;
        await tx.inventoryReservation.update({
          where: { id: keepId! },
          data: { reservedBaseQty: newQty, expiresAt: params.expiresAt },
        });
        if (extraIds.length > 0) {
          await tx.inventoryReservation.updateMany({
            where: { id: { in: extraIds }, status: "ACTIVE" },
            data: { status: "RELEASED", releasedAt: now },
          });
        }
      }
    } else if (newQty.greaterThan(0)) {
      await tx.inventoryReservation.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: params.orderId,
          productId,
          reservedBaseQty: newQty,
          status: "ACTIVE",
          expiresAt: params.expiresAt,
        },
      });
    }
  }
}

/**
 * Expires stale `PENDING` orders for a single store inside an active tenant transaction,
 * releasing their `InventoryReservation` holds back to `availableQty`.
 */
export async function expireStaleStoreReservationsInTx(
  tx: DbTransactionClient,
  params: {
    tenantId: string;
    storeId: string;
    now?: Date;
    limit?: number;
  },
): Promise<{ expiredOrderIds: string[]; releasedReservations: number }> {
  const now = params.now ?? new Date();
  const limit = params.limit ?? 50;

  const staleOrders = await tx.onlineOrder.findMany({
    where: {
      storeId: params.storeId,
      orderStatus: "PENDING",
      reservations: {
        some: {
          status: "ACTIVE",
          expiresAt: { lte: now },
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });

  if (staleOrders.length === 0) {
    return { expiredOrderIds: [], releasedReservations: 0 };
  }

  let releasedTotal = 0;
  const expiredOrderIds: string[] = [];

  for (const order of staleOrders) {
    const released = await releaseOrderReservationsInTx(tx, {
      storeId: params.storeId,
      orderId: order.id,
      nextStatus: "EXPIRED",
      releasedAt: now,
    });
    releasedTotal += released.releasedCount;

    const updated = await tx.onlineOrder.updateMany({
      where: { id: order.id, storeId: params.storeId, orderStatus: "PENDING" },
      data: {
        orderStatus: "CANCELLED",
        cancelledAt: now,
        rejectionOrCancelReason: "RESERVATION_EXPIRED",
      },
    });

    if (updated.count > 0) {
      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "SYSTEM",
          fromStatus: "PENDING",
          toStatus: "CANCELLED",
          note: "Pending order auto-cancelled after stock reservation window expired",
        },
      });
      expiredOrderIds.push(order.id);
    }
  }

  return {
    expiredOrderIds,
    releasedReservations: releasedTotal,
  };
}

/**
 * Tenant-safe reservation expiry sweeper iterating active online storefronts under `withTenantTx`.
 */
export async function sweepExpiredReservations(params?: {
  now?: Date;
  storeLimit?: number;
}): Promise<{ storesScanned: number; expiredOrders: number; releasedReservations: number }> {
  const now = params?.now ?? new Date();
  const stores = await prisma.store.findMany({
    where: { isActive: true, storefrontEnabled: true },
    take: params?.storeLimit ?? 250,
    select: { id: true, businessId: true },
  });

  let expiredOrders = 0;
  let releasedReservations = 0;

  for (const store of stores) {
    const res = await withTenantTx({ tenantId: store.businessId, storeId: store.id }, (tx) =>
      expireStaleStoreReservationsInTx(tx, {
        tenantId: store.businessId,
        storeId: store.id,
        now,
      }),
    );
    expiredOrders += res.expiredOrderIds.length;
    releasedReservations += res.releasedReservations;
  }

  return {
    storesScanned: stores.length,
    expiredOrders,
    releasedReservations,
  };
}
