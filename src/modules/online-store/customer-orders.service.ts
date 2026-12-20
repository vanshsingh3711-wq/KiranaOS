import type {
  FulfillmentType,
  OnlineOrderItemStatus,
  OnlineOrderStatus,
  OnlinePaymentMethod,
  OnlinePaymentStatus,
  Prisma,
} from "@prisma/client";
import { z } from "zod";
import { roundConversionFactor } from "@/modules/catalog/units";
import { loadCartDtoInTx, type StorefrontCartDto } from "@/modules/online-store/cart.service";
import { releaseOrderReservationsInTx } from "@/modules/online-store/reservation.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { withTenantTx } from "@/shared/db/tenant-tx";
import {
  formatFixedMoney,
  formatFixedQty,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import { conflictError, notFoundError, validationError } from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";

export const listCustomerOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const cancelCustomerOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export const approveAdjustmentSchema = z.object({
  approve: z.boolean(),
});

export interface CustomerOrderItemDto {
  id: string;
  productId: string;
  unitId: string;
  productName: string;
  unitSymbol: string;
  orderedUnitQty: string;
  actualUnitQty: string;
  unitPrice: string;
  taxAmount: string;
  lineTotal: string;
  substituteProductId: string | null;
  substituteProductName: string | null;
  status: OnlineOrderItemStatus;
}

export interface CustomerOrderEventDto {
  id: string;
  actorType: string;
  fromStatus: OnlineOrderStatus | null;
  toStatus: OnlineOrderStatus;
  note: string | null;
  createdAt: string;
}

export interface CustomerOrderSummaryDto {
  id: string;
  orderNumber: string;
  storeSlug: string;
  fulfillmentType: FulfillmentType;
  orderStatus: OnlineOrderStatus;
  paymentMethod: OnlinePaymentMethod;
  paymentStatus: OnlinePaymentStatus;
  subtotalGross: string;
  deliveryFee: string;
  grandTotal: string;
  adjustedGrandTotal: string | null;
  requiresCustomerApproval: boolean;
  itemCount: number;
  createdAt: string;
}

export interface CustomerOrderDetailDto extends CustomerOrderSummaryDto {
  taxAmount: string;
  adjustmentNote: string | null;
  customerNotes: string | null;
  rejectionOrCancelReason: string | null;
  deliveryPincode: string | null;
  deliveryAddress: Record<string, unknown> | null;
  assignedDeliveryNote: string | null;
  linkedInvoiceNumber: string | null;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  canCancel: boolean;
  items: CustomerOrderItemDto[];
  events: CustomerOrderEventDto[];
}

const CUSTOMER_ORDER_INCLUDE = {
  sale: { select: { invoiceNumber: true } },
  items: { orderBy: { id: "asc" as const } },
  events: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.OnlineOrderInclude;

type CustomerOrderRow = Prisma.OnlineOrderGetPayload<{ include: typeof CUSTOMER_ORDER_INCLUDE }>;

function mapCustomerOrderDetail(row: CustomerOrderRow, storeSlug: string): CustomerOrderDetailDto {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    storeSlug,
    fulfillmentType: row.fulfillmentType,
    orderStatus: row.orderStatus,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    subtotalGross: formatFixedMoney(row.subtotalGross),
    taxAmount: formatFixedMoney(row.taxAmount),
    deliveryFee: formatFixedMoney(row.deliveryFee),
    grandTotal: formatFixedMoney(row.grandTotal),
    adjustedGrandTotal: row.adjustedGrandTotal ? formatFixedMoney(row.adjustedGrandTotal) : null,
    requiresCustomerApproval: row.requiresCustomerApproval,
    itemCount: row.items.length,
    createdAt: row.createdAt.toISOString(),
    adjustmentNote: row.adjustmentNote,
    customerNotes: row.customerNotes,
    rejectionOrCancelReason: row.rejectionOrCancelReason,
    deliveryPincode: row.deliveryPincode,
    deliveryAddress: (row.deliveryAddressJson as Record<string, unknown> | null) ?? null,
    assignedDeliveryNote: row.assignedDeliveryNote,
    linkedInvoiceNumber: row.sale?.invoiceNumber ?? null,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    preparingAt: row.preparingAt ? row.preparingAt.toISOString() : null,
    readyAt: row.readyAt ? row.readyAt.toISOString() : null,
    dispatchedAt: row.dispatchedAt ? row.dispatchedAt.toISOString() : null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    canCancel: row.orderStatus === "PENDING" || row.orderStatus === "ACCEPTED",
    items: row.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      unitId: i.unitId,
      productName: i.productNameSnapshot,
      unitSymbol: i.unitSymbolSnapshot,
      orderedUnitQty: formatFixedQty(i.orderedUnitQty),
      actualUnitQty: formatFixedQty(i.actualUnitQty),
      unitPrice: formatFixedMoney(i.unitPrice),
      taxAmount: formatFixedMoney(i.taxAmount),
      lineTotal: formatFixedMoney(i.lineTotal),
      substituteProductId: i.substituteProductId,
      substituteProductName: i.substituteProductName,
      status: i.status,
    })),
    events: row.events.map((ev) => ({
      id: ev.id,
      actorType: ev.actorType,
      fromStatus: ev.fromStatus,
      toStatus: ev.toStatus,
      note: ev.note,
      createdAt: ev.createdAt.toISOString(),
    })),
  };
}

export async function listCustomerStoreOrders(params: {
  slug: string;
  customerAccountId: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: CustomerOrderSummaryDto[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 20));

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const where: Prisma.OnlineOrderWhereInput = {
      storeId: store.storeId,
      customerAccountId: params.customerAccountId,
    };

    const [total, rows] = await Promise.all([
      tx.onlineOrder.count({ where }),
      tx.onlineOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { items: true } },
        },
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        orderNumber: row.orderNumber,
        storeSlug: store.dto.slug,
        fulfillmentType: row.fulfillmentType,
        orderStatus: row.orderStatus,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        subtotalGross: formatFixedMoney(row.subtotalGross),
        deliveryFee: formatFixedMoney(row.deliveryFee),
        grandTotal: formatFixedMoney(row.grandTotal),
        adjustedGrandTotal: row.adjustedGrandTotal ? formatFixedMoney(row.adjustedGrandTotal) : null,
        requiresCustomerApproval: row.requiresCustomerApproval,
        itemCount: row._count.items,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  });
}

export async function getCustomerStoreOrderDetail(params: {
  slug: string;
  customerAccountId: string;
  orderId: string;
}): Promise<CustomerOrderDetailDto> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const order = await tx.onlineOrder.findFirst({
      where: {
        id: params.orderId,
        storeId: store.storeId,
        customerAccountId: params.customerAccountId,
      },
      include: CUSTOMER_ORDER_INCLUDE,
    });
    if (!order) {
      throw notFoundError("Order not found");
    }
    return mapCustomerOrderDetail(order, store.dto.slug);
  });
}

export async function cancelCustomerStoreOrder(params: {
  slug: string;
  customerAccountId: string;
  orderId: string;
  idempotencyKey: string;
  reason?: string;
}): Promise<{ order: CustomerOrderDetailDto; replayed: boolean; statusCode: number }> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const res = await withIdempotency<CustomerOrderDetailDto>(tx, {
      storeId: store.storeId,
      key: params.idempotencyKey,
      endpoint: `POST:/api/public/store/[slug]/orders/${params.orderId}/cancel`,
      payload: {
        customerAccountId: params.customerAccountId,
        orderId: params.orderId,
        reason: params.reason ?? null,
      },
      statusCode: 200,
      execute: async () => {
        const now = new Date();
        const order = await tx.onlineOrder.findFirst({
          where: {
            id: params.orderId,
            storeId: store.storeId,
            customerAccountId: params.customerAccountId,
          },
          include: CUSTOMER_ORDER_INCLUDE,
        });
        if (!order) {
          throw notFoundError("Order not found");
        }
        if (order.orderStatus !== "PENDING" && order.orderStatus !== "ACCEPTED") {
          throw conflictError(
            "CONFLICT",
            `Orders in "${order.orderStatus}" status can no longer be cancelled self-service; contact ${store.dto.name}.`,
          );
        }

        await releaseOrderReservationsInTx(tx, {
          storeId: store.storeId,
          orderId: order.id,
          nextStatus: "RELEASED",
          releasedAt: now,
        });

        const reasonText = params.reason ?? "Cancelled by customer";
        await tx.onlineOrder.update({
          where: { id: order.id },
          data: {
            orderStatus: "CANCELLED",
            cancelledAt: now,
            requiresCustomerApproval: false,
            rejectionOrCancelReason: reasonText,
          },
        });

        await tx.onlineOrderEvent.create({
          data: {
            tenantId: store.tenantId,
            storeId: store.storeId,
            orderId: order.id,
            actorType: "CUSTOMER",
            customerAccountId: params.customerAccountId,
            fromStatus: order.orderStatus,
            toStatus: "CANCELLED",
            note: reasonText,
          },
        });

        const refreshed = await tx.onlineOrder.findUniqueOrThrow({
          where: { id: order.id },
          include: CUSTOMER_ORDER_INCLUDE,
        });
        return mapCustomerOrderDetail(refreshed, store.dto.slug);
      },
    });

    return {
      order: res.data,
      replayed: res.replayed,
      statusCode: res.statusCode,
    };
  });
}

export async function respondToOrderAdjustment(params: {
  slug: string;
  customerAccountId: string;
  orderId: string;
  idempotencyKey: string;
  approve: boolean;
}): Promise<{ order: CustomerOrderDetailDto; replayed: boolean; statusCode: number }> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const res = await withIdempotency<CustomerOrderDetailDto>(tx, {
      storeId: store.storeId,
      key: params.idempotencyKey,
      endpoint: `POST:/api/public/store/[slug]/orders/${params.orderId}/approve-adjustment`,
      payload: {
        customerAccountId: params.customerAccountId,
        orderId: params.orderId,
        approve: params.approve,
      },
      statusCode: 200,
      execute: async () => {
        const now = new Date();
        const order = await tx.onlineOrder.findFirst({
          where: {
            id: params.orderId,
            storeId: store.storeId,
            customerAccountId: params.customerAccountId,
          },
          include: CUSTOMER_ORDER_INCLUDE,
        });
        if (!order) {
          throw notFoundError("Order not found");
        }
        if (!order.requiresCustomerApproval || order.adjustedGrandTotal === null) {
          throw conflictError("CONFLICT", "No pending weight or substitution approval on this order");
        }
        if (
          order.orderStatus === "CANCELLED" ||
          order.orderStatus === "REJECTED" ||
          order.orderStatus === "DELIVERED"
        ) {
          throw conflictError("CONFLICT", `Cannot modify order in "${order.orderStatus}" status`);
        }

        if (params.approve) {
          const activeItems = order.items.filter(
            (i) => i.status !== "OUT_OF_STOCK" && i.status !== "CANCELLED",
          );
          let sumTax = toDecimal(0);
          for (const i of activeItems) {
            sumTax = roundMoney(sumTax.plus(roundMoney(i.taxAmount.toFixed(2))));
          }
          const adjustedTotal = roundMoney(order.adjustedGrandTotal.toFixed(2));
          const delFee = roundMoney(order.deliveryFee.toFixed(2));
          const nextSubtotal = roundMoney(adjustedTotal.minus(delFee));

          await tx.onlineOrder.update({
            where: { id: order.id },
            data: {
              subtotalGross: nextSubtotal.greaterThan(0) ? nextSubtotal : toDecimal(0),
              taxAmount: sumTax,
              grandTotal: adjustedTotal,
              requiresCustomerApproval: false,
            },
          });

          await tx.onlineOrderEvent.create({
            data: {
              tenantId: store.tenantId,
              storeId: store.storeId,
              orderId: order.id,
              actorType: "CUSTOMER",
              customerAccountId: params.customerAccountId,
              fromStatus: order.orderStatus,
              toStatus: order.orderStatus,
              note: `Customer approved updated total ₹${formatFixedMoney(adjustedTotal)}`,
            },
          });
        } else {
          await releaseOrderReservationsInTx(tx, {
            storeId: store.storeId,
            orderId: order.id,
            nextStatus: "RELEASED",
            releasedAt: now,
          });

          await tx.onlineOrder.update({
            where: { id: order.id },
            data: {
              orderStatus: "CANCELLED",
              cancelledAt: now,
              requiresCustomerApproval: false,
              rejectionOrCancelReason: "CUSTOMER_REJECTED_ADJUSTMENT",
            },
          });

          await tx.onlineOrderEvent.create({
            data: {
              tenantId: store.tenantId,
              storeId: store.storeId,
              orderId: order.id,
              actorType: "CUSTOMER",
              customerAccountId: params.customerAccountId,
              fromStatus: order.orderStatus,
              toStatus: "CANCELLED",
              note: "Customer declined adjusted total and cancelled order",
            },
          });
        }

        const refreshed = await tx.onlineOrder.findUniqueOrThrow({
          where: { id: order.id },
          include: CUSTOMER_ORDER_INCLUDE,
        });
        return mapCustomerOrderDetail(refreshed, store.dto.slug);
      },
    });

    return {
      order: res.data,
      replayed: res.replayed,
      statusCode: res.statusCode,
    };
  });
}

export async function reorderCustomerStoreOrder(params: {
  slug: string;
  customerAccountId: string;
  orderId: string;
}): Promise<{
  cart: StorefrontCartDto;
  addedCount: number;
  skippedItems: Array<{ productName: string; reason: string }>;
}> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const order = await tx.onlineOrder.findFirst({
      where: {
        id: params.orderId,
        storeId: store.storeId,
        customerAccountId: params.customerAccountId,
      },
      include: {
        items: { orderBy: { id: "asc" } },
      },
    });
    if (!order) {
      throw notFoundError("Order not found");
    }

    const activeOrderItems = order.items.filter(
      (i) => i.status !== "OUT_OF_STOCK" && i.status !== "CANCELLED",
    );
    if (activeOrderItems.length === 0) {
      throw validationError("No reorderable items found in this order");
    }

    const targetProductIds = Array.from(
      new Set(activeOrderItems.map((i) => i.substituteProductId ?? i.productId)),
    );

    const products = await tx.product.findMany({
      where: {
        id: { in: targetProductIds },
        storeId: store.storeId,
        isActive: true,
        onlineVisible: true,
      },
      include: {
        inventoryBalance: { select: { onHandQty: true, reservedQty: true } },
        productUnits: true,
      },
    });
    const prodMap = new Map(products.map((p) => [p.id, p]));

    const cart = await tx.onlineCart.upsert({
      where: {
        storeId_customerAccountId: {
          storeId: store.storeId,
          customerAccountId: params.customerAccountId,
        },
      },
      create: {
        tenantId: store.tenantId,
        storeId: store.storeId,
        customerAccountId: params.customerAccountId,
      },
      update: {},
    });

    let addedCount = 0;
    const skippedItems: Array<{ productName: string; reason: string }> = [];

    for (const item of activeOrderItems) {
      const targetProdId = item.substituteProductId ?? item.productId;
      const product = prodMap.get(targetProdId);
      const displayName = item.substituteProductName ?? item.productNameSnapshot;

      if (!product) {
        skippedItems.push({ productName: displayName, reason: "Currently unavailable online" });
        continue;
      }

      const unitLink = product.productUnits.find((pu) => pu.unitId === item.unitId);
      if (!unitLink) {
        skippedItems.push({ productName: product.name, reason: "Selected unit no longer sold" });
        continue;
      }

      const factor = roundConversionFactor(unitLink.factorToBase.toFixed(6));
      const defaultSaleLink =
        product.productUnits.find(
          (pu) => pu.unitId === product.defaultSaleUnitId || pu.isDefaultSale,
        ) ?? product.productUnits[0];
      const defaultFactor = defaultSaleLink
        ? roundConversionFactor(defaultSaleLink.factorToBase.toFixed(6))
        : toDecimal(1);

      const onHand = toDecimal(product.inventoryBalance?.onHandQty.toFixed(3) ?? "0");
      const reserved = toDecimal(product.inventoryBalance?.reservedQty.toFixed(3) ?? "0");
      const availableBase = onHand.minus(reserved).greaterThan(0)
        ? roundQty(onHand.minus(reserved))
        : toDecimal(0);
      const availableUnitQty = factor.greaterThan(0)
        ? roundQty(availableBase.dividedBy(factor))
        : availableBase;

      if (!availableUnitQty.greaterThan(0)) {
        skippedItems.push({ productName: product.name, reason: "Out of stock" });
        continue;
      }

      const existingCartItem = await tx.onlineCartItem.findUnique({
        where: {
          cartId_productId_unitId: {
            cartId: cart.id,
            productId: product.id,
            unitId: item.unitId,
          },
        },
      });
      const prevQty = existingCartItem ? roundQty(existingCartItem.unitQty.toFixed(3)) : toDecimal(0);
      const desiredAdd = roundQty(item.orderedUnitQty.toFixed(3));
      let nextQty = roundQty(prevQty.plus(desiredAdd));

      if (nextQty.greaterThan(availableUnitQty)) {
        nextQty = availableUnitQty;
      }
      if (product.maxOrderQty !== null && defaultFactor.greaterThan(0)) {
        const maxInUnit = roundQty(
          toDecimal(product.maxOrderQty.toFixed(3)).times(defaultFactor).dividedBy(factor),
        );
        if (nextQty.greaterThan(maxInUnit)) {
          nextQty = maxInUnit;
        }
      }

      if (!nextQty.greaterThan(prevQty)) {
        skippedItems.push({ productName: product.name, reason: "Max limit or stock already in cart" });
        continue;
      }

      await tx.onlineCartItem.upsert({
        where: {
          cartId_productId_unitId: {
            cartId: cart.id,
            productId: product.id,
            unitId: item.unitId,
          },
        },
        create: {
          tenantId: store.tenantId,
          storeId: store.storeId,
          cartId: cart.id,
          productId: product.id,
          unitId: item.unitId,
          unitQty: nextQty,
        },
        update: {
          unitQty: nextQty,
        },
      });
      addedCount += 1;
    }

    const updatedCart = await loadCartDtoInTx(tx, store, {
      customerAccountId: params.customerAccountId,
    });

    return {
      cart: updatedCart,
      addedCount,
      skippedItems,
    };
  });
}
