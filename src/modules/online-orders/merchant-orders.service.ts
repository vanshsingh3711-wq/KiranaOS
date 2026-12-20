import type {
  FulfillmentType,
  OnlineOrderItemStatus,
  OnlineOrderStatus,
  OnlinePaymentMethod,
  OnlinePaymentStatus,
  Prisma,
} from "@prisma/client";
import { z } from "zod";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { convertToBaseQty, deriveEquivalentUnitPrice, roundConversionFactor } from "@/modules/catalog/units";
import {
  expireStaleStoreReservationsInTx,
  extendOrderReservationsInTx,
  releaseOrderReservationsInTx,
  replaceOrderReservationsInTx,
} from "@/modules/online-store/reservation.service";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import { sendOrderStatusWhatsAppNotification } from "@/modules/whatsapp/whatsapp.service";
import { withTenantTx } from "@/shared/db/tenant-tx";
import {
  formatFixedMoney,
  formatFixedQty,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import {
  conflictError,
  DomainError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";

export const listMerchantOrdersQuerySchema = z.object({
  status: z
    .enum([
      "ALL",
      "PENDING",
      "ACCEPTED",
      "PREPARING",
      "READY_FOR_PICKUP",
      "DISPATCHED",
      "DELIVERED",
      "REJECTED",
      "CANCELLED",
    ])
    .optional()
    .default("ALL"),
  fulfillmentType: z.enum(["ALL", "DELIVERY", "PICKUP"]).optional().default("ALL"),
  paymentStatus: z
    .enum(["ALL", "UNPAID", "PENDING", "PAID", "FAILED", "REFUND_PENDING", "PARTIALLY_REFUNDED", "REFUNDED"])
    .optional()
    .default("ALL"),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const rejectOrCancelOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(2, "Provide a brief reason")
    .max(300),
});

export const prepareOrderSchema = z.object({
  adjustmentNote: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        status: z.enum(["ORDERED", "PACKED", "SUBSTITUTED", "OUT_OF_STOCK"]).optional(),
        actualUnitQty: z
          .union([z.string(), z.number()])
          .transform((v) => (typeof v === "number" ? String(v) : v.trim()))
          .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) >= 0 && Number(v) <= 100000, {
            message: "Quantity must be zero or positive",
          })
          .optional(),
        substituteProductId: z.string().uuid().nullable().optional(),
      }),
    )
    .optional()
    .default([]),
});

export const dispatchOrderSchema = z.object({
  assignedDeliveryNote: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export interface MerchantOrderItemDto {
  id: string;
  productId: string;
  productName: string;
  unitId: string;
  unitSymbol: string;
  orderedUnitQty: string;
  actualUnitQty: string;
  orderedBaseQty: string;
  actualBaseQty: string;
  unitPrice: string;
  taxAmount: string;
  lineTotal: string;
  substituteProductId: string | null;
  substituteProductName: string | null;
  status: OnlineOrderItemStatus;
  isLoose: boolean;
}

export interface MerchantOrderEventDto {
  id: string;
  actorType: string;
  fromStatus: OnlineOrderStatus | null;
  toStatus: OnlineOrderStatus;
  note: string | null;
  createdAt: string;
}

export interface MerchantOrderSummaryDto {
  id: string;
  orderNumber: string;
  fulfillmentType: FulfillmentType;
  orderStatus: OnlineOrderStatus;
  paymentMethod: OnlinePaymentMethod;
  paymentStatus: OnlinePaymentStatus;
  subtotalGross: string;
  taxAmount: string;
  deliveryFee: string;
  grandTotal: string;
  adjustedGrandTotal: string | null;
  requiresCustomerApproval: boolean;
  customerName: string | null;
  customerPhone: string;
  deliveryPincode: string | null;
  itemCount: number;
  createdAt: string;
}

export interface MerchantOrderDetailDto extends MerchantOrderSummaryDto {
  adjustmentNote: string | null;
  customerNotes: string | null;
  rejectionOrCancelReason: string | null;
  deliveryAddress: Record<string, unknown> | null;
  assignedDeliveryNote: string | null;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  saleId: string | null;
  items: MerchantOrderItemDto[];
  events: MerchantOrderEventDto[];
}

export const ORDER_DETAIL_INCLUDE = {
  customerAccount: {
    select: { id: true, fullName: true, phone: true },
  },
  items: {
    orderBy: { id: "asc" as const },
    include: {
      product: { select: { isLoose: true } },
    },
  },
  events: {
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.OnlineOrderInclude;

export type OrderWithDetails = Prisma.OnlineOrderGetPayload<{ include: typeof ORDER_DETAIL_INCLUDE }>;

export function mapMerchantOrderDetailDto(row: OrderWithDetails): MerchantOrderDetailDto {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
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
    customerName: row.customerAccount.fullName,
    customerPhone: row.customerAccount.phone,
    deliveryPincode: row.deliveryPincode,
    itemCount: row.items.length,
    createdAt: row.createdAt.toISOString(),
    adjustmentNote: row.adjustmentNote,
    customerNotes: row.customerNotes,
    rejectionOrCancelReason: row.rejectionOrCancelReason,
    deliveryAddress: (row.deliveryAddressJson as Record<string, unknown> | null) ?? null,
    assignedDeliveryNote: row.assignedDeliveryNote,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    preparingAt: row.preparingAt ? row.preparingAt.toISOString() : null,
    readyAt: row.readyAt ? row.readyAt.toISOString() : null,
    dispatchedAt: row.dispatchedAt ? row.dispatchedAt.toISOString() : null,
    deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    saleId: row.saleId,
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productNameSnapshot,
      unitId: item.unitId,
      unitSymbol: item.unitSymbolSnapshot,
      orderedUnitQty: formatFixedQty(item.orderedUnitQty),
      actualUnitQty: formatFixedQty(item.actualUnitQty),
      orderedBaseQty: formatFixedQty(item.orderedBaseQty),
      actualBaseQty: formatFixedQty(item.actualBaseQty),
      unitPrice: formatFixedMoney(item.unitPrice),
      taxAmount: formatFixedMoney(item.taxAmount),
      lineTotal: formatFixedMoney(item.lineTotal),
      substituteProductId: item.substituteProductId,
      substituteProductName: item.substituteProductName,
      status: item.status,
      isLoose: item.product.isLoose,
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

export async function listMerchantOnlineOrders(params: {
  tenantId: string;
  storeId: string;
  query: z.infer<typeof listMerchantOrdersQuerySchema>;
}): Promise<{
  items: MerchantOrderSummaryDto[];
  countsByStatus: Record<OnlineOrderStatus, number>;
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}> {
  return withTenantTx({ tenantId: params.tenantId, storeId: params.storeId }, async (tx) => {
    await expireStaleStoreReservationsInTx(tx, {
      tenantId: params.tenantId,
      storeId: params.storeId,
    });

    const where: Prisma.OnlineOrderWhereInput = { storeId: params.storeId };
    if (params.query.status !== "ALL") where.orderStatus = params.query.status;
    if (params.query.fulfillmentType !== "ALL") {
      where.fulfillmentType = params.query.fulfillmentType;
    }
    if (params.query.paymentStatus !== "ALL") where.paymentStatus = params.query.paymentStatus;

    const search = params.query.search?.trim();
    if (search) {
      where.OR = [
        { orderNumber: { contains: search, mode: "insensitive" } },
        { customerAccount: { phone: { contains: search, mode: "insensitive" } } },
        { customerAccount: { fullName: { contains: search, mode: "insensitive" } } },
        { deliveryPincode: { contains: search, mode: "insensitive" } },
      ];
    }

    const [total, rows, grouped] = await Promise.all([
      tx.onlineOrder.count({ where }),
      tx.onlineOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (params.query.page - 1) * params.query.pageSize,
        take: params.query.pageSize,
        include: {
          customerAccount: { select: { fullName: true, phone: true } },
          _count: { select: { items: true } },
        },
      }),
      tx.onlineOrder.groupBy({
        by: ["orderStatus"],
        where: { storeId: params.storeId },
        _count: { _all: true },
      }),
    ]);

    const countsByStatus: Record<OnlineOrderStatus, number> = {
      PENDING: 0,
      ACCEPTED: 0,
      REJECTED: 0,
      PREPARING: 0,
      READY_FOR_PICKUP: 0,
      DISPATCHED: 0,
      DELIVERED: 0,
      CANCELLED: 0,
    };
    for (const g of grouped) {
      countsByStatus[g.orderStatus] = g._count._all;
    }

    return {
      items: rows.map((row) => ({
        id: row.id,
        orderNumber: row.orderNumber,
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
        customerName: row.customerAccount.fullName,
        customerPhone: row.customerAccount.phone,
        deliveryPincode: row.deliveryPincode,
        itemCount: row._count.items,
        createdAt: row.createdAt.toISOString(),
      })),
      countsByStatus,
      meta: {
        page: params.query.page,
        pageSize: params.query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / params.query.pageSize)),
      },
    };
  });
}

export async function getMerchantOnlineOrderDetail(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
}): Promise<MerchantOrderDetailDto> {
  return withTenantTx({ tenantId: params.tenantId, storeId: params.storeId }, async (tx) => {
    const order = await tx.onlineOrder.findFirst({
      where: { id: params.orderId, storeId: params.storeId },
      include: ORDER_DETAIL_INCLUDE,
    });
    if (!order) {
      throw notFoundError("Online order not found");
    }
    return mapMerchantOrderDetailDto(order);
  });
}

export async function acceptMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      await expireStaleStoreReservationsInTx(tx, {
        tenantId: params.tenantId,
        storeId: params.storeId,
        now,
      });

      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: ORDER_DETAIL_INCLUDE,
        }),
        tx.store.findUniqueOrThrow({
          where: { id: params.storeId },
          select: { name: true },
        }),
      ]);

      if (!order) {
        throw notFoundError("Online order not found");
      }
      if (order.orderStatus !== "PENDING") {
        throw conflictError(
          "CONFLICT",
          `Cannot accept order in "${order.orderStatus}" status`,
        );
      }

      // Extend active reservation hold by 24 hours once accepted for packing
      const extendedExpiry = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      await extendOrderReservationsInTx(tx, {
        storeId: params.storeId,
        orderId: order.id,
        expiresAt: extendedExpiry,
      });

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: "ACCEPTED",
          acceptedAt: now,
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: "PENDING",
          toStatus: "ACCEPTED",
          note: "Order accepted by storekeeper",
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: { orderStatus: "PENDING" },
        afterJson: { orderStatus: "ACCEPTED" },
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  await sendOrderStatusWhatsAppNotification({
    tenantId: params.tenantId,
    storeId: params.storeId,
    storeName,
    actorUserId: params.actorUserId,
    orderNumber: dto.orderNumber,
    recipientPhone: dto.customerPhone,
    statusLabel: "ACCEPTED (Packing soon)",
    grandTotal: dto.grandTotal,
  });

  return dto;
}

export async function rejectMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  reason: string;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 2) {
    throw validationError("Rejection reason is required");
  }

  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: ORDER_DETAIL_INCLUDE,
        }),
        tx.store.findUniqueOrThrow({
          where: { id: params.storeId },
          select: { name: true },
        }),
      ]);

      if (!order) {
        throw notFoundError("Online order not found");
      }
      if (order.orderStatus !== "PENDING") {
        throw conflictError(
          "CONFLICT",
          `Only PENDING orders can be rejected (current status: ${order.orderStatus})`,
        );
      }

      await releaseOrderReservationsInTx(tx, {
        storeId: params.storeId,
        orderId: order.id,
        nextStatus: "RELEASED",
        releasedAt: now,
      });

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: "REJECTED",
          requiresCustomerApproval: false,
          rejectionOrCancelReason: trimmedReason,
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: "PENDING",
          toStatus: "REJECTED",
          note: `Rejected: ${trimmedReason}`,
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: { orderStatus: "PENDING" },
        afterJson: { orderStatus: "REJECTED", reason: trimmedReason },
        reason: trimmedReason,
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  await sendOrderStatusWhatsAppNotification({
    tenantId: params.tenantId,
    storeId: params.storeId,
    storeName,
    actorUserId: params.actorUserId,
    orderNumber: dto.orderNumber,
    recipientPhone: dto.customerPhone,
    statusLabel: "REJECTED",
    grandTotal: dto.grandTotal,
    extraNote: `Reason: ${trimmedReason}`,
  });

  return dto;
}

export async function prepareMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  input: z.infer<typeof prepareOrderSchema>;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: {
            items: { orderBy: { id: "asc" } },
          },
        }),
        tx.store.findUniqueOrThrow({
          where: { id: params.storeId },
          select: { name: true, gstRegistrationType: true },
        }),
      ]);

      if (!order) {
        throw notFoundError("Online order not found");
      }
      if (order.orderStatus !== "ACCEPTED" && order.orderStatus !== "PREPARING") {
        throw conflictError(
          "CONFLICT",
          `Order must be ACCEPTED or PREPARING to pack or weigh items (current: ${order.orderStatus})`,
        );
      }

      const adjByItemId = new Map(params.input.items.map((a) => [a.orderItemId, a]));
      for (const adj of params.input.items) {
        if (!order.items.some((i) => i.id === adj.orderItemId)) {
          throw notFoundError("Order item does not belong to this order");
        }
      }

      // Load any requested substitute products strictly scoped to this store
      const subProductIds = Array.from(
        new Set(
          params.input.items
            .map((a) => a.substituteProductId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const subProducts =
        subProductIds.length > 0
          ? await tx.product.findMany({
              where: { id: { in: subProductIds }, storeId: params.storeId, isActive: true },
              include: {
                defaultSaleUnit: { select: { id: true, symbol: true } },
                productUnits: true,
              },
            })
          : [];
      const subMap = new Map(subProducts.map((p) => [p.id, p]));

      const updatedLines: Array<{
        orderItemId: string;
        status: OnlineOrderItemStatus;
        unitId: string;
        unitSymbolSnapshot: string;
        conversionFactor: Prisma.Decimal;
        actualUnitQty: Prisma.Decimal;
        actualBaseQty: Prisma.Decimal;
        unitPrice: Prisma.Decimal;
        gstRate: string;
        taxMode: "INCLUSIVE" | "EXCLUSIVE";
        substituteProductId: string | null;
        substituteProductName: string | null;
        effectiveProductId: string;
        effectiveProductName: string;
      }> = [];

      for (const item of order.items) {
        const adj = adjByItemId.get(item.id);
        let nextStatus: OnlineOrderItemStatus = adj?.status ?? (item.status === "ORDERED" ? "PACKED" : item.status);
        let nextSubId =
          adj?.substituteProductId !== undefined ? adj.substituteProductId : item.substituteProductId;
        let nextSubName = item.substituteProductName;
        let nextUnitId = item.unitId;
        let nextUnitSymbol = item.unitSymbolSnapshot;
        let nextFactor = roundConversionFactor(item.conversionFactor.toFixed(6));
        let nextUnitPrice = roundMoney(item.unitPrice.toFixed(2));
        let nextGstRate = item.gstRate.toFixed(2);
        let nextTaxMode = item.taxModeSnapshot;
        let nextUnitQty = roundQty(
          adj?.actualUnitQty !== undefined ? adj.actualUnitQty : item.actualUnitQty.toFixed(3),
        );

        if (nextStatus === "OUT_OF_STOCK" || nextStatus === "CANCELLED" || nextUnitQty.isZero()) {
          nextStatus = "OUT_OF_STOCK";
          nextUnitQty = toDecimal(0);
          updatedLines.push({
            orderItemId: item.id,
            status: nextStatus,
            unitId: nextUnitId,
            unitSymbolSnapshot: nextUnitSymbol,
            conversionFactor: item.conversionFactor,
            actualUnitQty: nextUnitQty,
            actualBaseQty: toDecimal(0),
            unitPrice: nextUnitPrice,
            gstRate: nextGstRate,
            taxMode: nextTaxMode,
            substituteProductId: null,
            substituteProductName: null,
            effectiveProductId: item.productId,
            effectiveProductName: item.productNameSnapshot,
          });
          continue;
        }

        let effectiveProductId = item.productId;
        let effectiveProductName = item.productNameSnapshot;

        if (nextSubId && nextSubId !== item.productId) {
          const sub = subMap.get(nextSubId);
          if (!sub && adj?.substituteProductId) {
            throw notFoundError("Substitute product not found or inactive in this store");
          }
          if (sub) {
            effectiveProductId = sub.id;
            effectiveProductName = sub.name;
            nextSubName = sub.name;
            nextStatus = "SUBSTITUTED";

            const matchingUnitLink = sub.productUnits.find((pu) => pu.unitId === item.unitId);
            const defaultSaleLink =
              sub.productUnits.find(
                (pu) => pu.unitId === sub.defaultSaleUnitId || pu.isDefaultSale,
              ) ?? sub.productUnits[0];
            const chosenLink = matchingUnitLink ?? defaultSaleLink;

            nextUnitId = chosenLink?.unitId ?? sub.defaultSaleUnitId;
            nextUnitSymbol = matchingUnitLink ? item.unitSymbolSnapshot : sub.defaultSaleUnit.symbol;
            nextFactor = chosenLink
              ? roundConversionFactor(chosenLink.factorToBase.toFixed(6))
              : toDecimal(1);

            const defaultFactor = defaultSaleLink
              ? roundConversionFactor(defaultSaleLink.factorToBase.toFixed(6))
              : toDecimal(1);
            const subBasePrice = roundMoney((sub.onlinePriceOverride ?? sub.sellingPrice).toFixed(2));
            nextUnitPrice = deriveEquivalentUnitPrice(subBasePrice, defaultFactor, nextFactor);
            nextGstRate = sub.gstRate.toFixed(2);
            nextTaxMode = sub.taxMode;
          }
        } else {
          nextSubId = null;
          nextSubName = null;
        }

        const actualBaseQty = convertToBaseQty(nextUnitQty, nextFactor);
        updatedLines.push({
          orderItemId: item.id,
          status: nextStatus,
          unitId: nextUnitId,
          unitSymbolSnapshot: nextUnitSymbol,
          conversionFactor: nextFactor as unknown as Prisma.Decimal,
          actualUnitQty: nextUnitQty,
          actualBaseQty,
          unitPrice: nextUnitPrice,
          gstRate: nextGstRate,
          taxMode: nextTaxMode,
          substituteProductId: nextSubId,
          substituteProductName: nextSubName,
          effectiveProductId,
          effectiveProductName,
        });
      }

      const activeLines = updatedLines.filter((l) => l.status !== "OUT_OF_STOCK");
      if (activeLines.length === 0) {
        throw validationError(
          "At least one active item must remain when preparing an order; reject or cancel the order if all items are out of stock.",
        );
      }

      const computed = computePosSaleTotals({
        gstRegistrationType: store.gstRegistrationType,
        billDiscountAmount: 0,
        applyRoundOff: false,
        lines: activeLines.map((l) => ({
          unitQty: l.actualUnitQty,
          conversionFactor: l.conversionFactor,
          unitPrice: l.unitPrice,
          lineDiscountAmount: 0,
          taxMode: l.taxMode,
          gstRate: l.gstRate,
        })),
      });

      // Reconcile reservations against active items (FOR UPDATE row locks in productId ASC order)
      await replaceOrderReservationsInTx(tx, {
        tenantId: params.tenantId,
        storeId: params.storeId,
        orderId: order.id,
        expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
        targetItems: activeLines.map((l) => ({
          productId: l.effectiveProductId,
          productName: l.effectiveProductName,
          qtyBase: l.actualBaseQty,
        })),
      });

      let activeIdx = 0;
      for (const line of updatedLines) {
        if (line.status === "OUT_OF_STOCK") {
          await tx.onlineOrderItem.update({
            where: { id: line.orderItemId },
            data: {
              status: "OUT_OF_STOCK",
              actualUnitQty: toDecimal(0),
              actualBaseQty: toDecimal(0),
              taxAmount: toDecimal(0),
              lineTotal: toDecimal(0),
              substituteProductId: null,
              substituteProductName: null,
            },
          });
        } else {
          const calc = computed.lines[activeIdx++]!;
          await tx.onlineOrderItem.update({
            where: { id: line.orderItemId },
            data: {
              status: line.status,
              unitId: line.unitId,
              unitSymbolSnapshot: line.unitSymbolSnapshot,
              conversionFactor: line.conversionFactor,
              actualUnitQty: line.actualUnitQty,
              actualBaseQty: line.actualBaseQty,
              unitPrice: line.unitPrice,
              taxModeSnapshot: line.taxMode,
              gstRate: line.gstRate,
              taxAmount: calc.taxAmount,
              lineTotal: calc.lineTotal,
              substituteProductId: line.substituteProductId,
              substituteProductName: line.substituteProductName,
            },
          });
        }
      }

      const newSubtotalGross = roundMoney(computed.grandTotal);
      const newAdjustedGrandTotal = roundMoney(
        newSubtotalGross.plus(roundMoney(order.deliveryFee.toFixed(2))),
      );
      const originalGrandTotal = roundMoney(order.grandTotal.toFixed(2));
      const priceIncreased = newAdjustedGrandTotal.greaterThan(originalGrandTotal);

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: "PREPARING",
          preparingAt: order.preparingAt ?? now,
          adjustedGrandTotal: newAdjustedGrandTotal,
          requiresCustomerApproval: priceIncreased,
          adjustmentNote: params.input.adjustmentNote ?? order.adjustmentNote,
          ...(priceIncreased
            ? {}
            : {
                subtotalGross: newSubtotalGross,
                taxAmount: computed.taxAmount,
                grandTotal: newAdjustedGrandTotal,
              }),
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: order.orderStatus,
          toStatus: "PREPARING",
          note: priceIncreased
            ? `Packed with updated total ₹${formatFixedMoney(newAdjustedGrandTotal)} (awaiting customer approval)`
            : params.input.adjustmentNote ?? "Items weighed & packed",
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: {
          orderStatus: order.orderStatus,
          grandTotal: formatFixedMoney(originalGrandTotal),
        },
        afterJson: {
          orderStatus: "PREPARING",
          adjustedGrandTotal: formatFixedMoney(newAdjustedGrandTotal),
          requiresCustomerApproval: priceIncreased,
        },
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  if (dto.requiresCustomerApproval && dto.adjustedGrandTotal) {
    await sendOrderStatusWhatsAppNotification({
      tenantId: params.tenantId,
      storeId: params.storeId,
      storeName,
      actorUserId: params.actorUserId,
      orderNumber: dto.orderNumber,
      recipientPhone: dto.customerPhone,
      statusLabel: "APPROVAL NEEDED",
      grandTotal: dto.adjustedGrandTotal,
      extraNote: `Actual weighed/substituted bill is ₹${dto.adjustedGrandTotal} (was ₹${dto.grandTotal}). Please approve or review in your storefront orders.`,
    });
  }

  return dto;
}

export async function markMerchantOrderReadyPickup(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: ORDER_DETAIL_INCLUDE,
        }),
        tx.store.findUniqueOrThrow({ where: { id: params.storeId }, select: { name: true } }),
      ]);

      if (!order) throw notFoundError("Online order not found");
      if (order.fulfillmentType !== "PICKUP") {
        throw validationError("Only Store Pickup orders can be marked Ready for Pickup");
      }
      if (order.orderStatus !== "ACCEPTED" && order.orderStatus !== "PREPARING") {
        throw conflictError(
          "CONFLICT",
          `Cannot mark Ready for Pickup from "${order.orderStatus}" status`,
        );
      }
      if (order.requiresCustomerApproval) {
        throw new DomainError(
          "APPROVAL_REQUIRED",
          "Customer must approve the adjusted order total before marking Ready for Pickup",
          409,
        );
      }

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: "READY_FOR_PICKUP",
          readyAt: now,
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: order.orderStatus,
          toStatus: "READY_FOR_PICKUP",
          note: "Order packed and ready for customer pickup",
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: { orderStatus: order.orderStatus },
        afterJson: { orderStatus: "READY_FOR_PICKUP" },
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  await sendOrderStatusWhatsAppNotification({
    tenantId: params.tenantId,
    storeId: params.storeId,
    storeName,
    actorUserId: params.actorUserId,
    orderNumber: dto.orderNumber,
    recipientPhone: dto.customerPhone,
    statusLabel: "READY FOR PICKUP",
    grandTotal: dto.grandTotal,
    extraNote: `Your order is packed and ready for pickup at ${storeName}.`,
  });

  return dto;
}

export async function dispatchMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  assignedDeliveryNote?: string;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: ORDER_DETAIL_INCLUDE,
        }),
        tx.store.findUniqueOrThrow({ where: { id: params.storeId }, select: { name: true } }),
      ]);

      if (!order) throw notFoundError("Online order not found");
      if (order.fulfillmentType !== "DELIVERY") {
        throw validationError("Only Home Delivery orders can be marked Dispatched");
      }
      if (order.orderStatus !== "ACCEPTED" && order.orderStatus !== "PREPARING") {
        throw conflictError(
          "CONFLICT",
          `Cannot dispatch order from "${order.orderStatus}" status`,
        );
      }
      if (order.requiresCustomerApproval) {
        throw new DomainError(
          "APPROVAL_REQUIRED",
          "Customer must approve the adjusted order total before dispatching delivery",
          409,
        );
      }

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: "DISPATCHED",
          dispatchedAt: now,
          assignedDeliveryNote: params.assignedDeliveryNote ?? order.assignedDeliveryNote,
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: order.orderStatus,
          toStatus: "DISPATCHED",
          note: params.assignedDeliveryNote
            ? `Dispatched for delivery (${params.assignedDeliveryNote})`
            : "Dispatched for delivery",
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: { orderStatus: order.orderStatus },
        afterJson: {
          orderStatus: "DISPATCHED",
          assignedDeliveryNote: params.assignedDeliveryNote ?? null,
        },
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  await sendOrderStatusWhatsAppNotification({
    tenantId: params.tenantId,
    storeId: params.storeId,
    storeName,
    actorUserId: params.actorUserId,
    orderNumber: dto.orderNumber,
    recipientPhone: dto.customerPhone,
    statusLabel: "OUT FOR DELIVERY",
    grandTotal: dto.grandTotal,
    extraNote: dto.assignedDeliveryNote ? `Delivery note: ${dto.assignedDeliveryNote}` : undefined,
  });

  return dto;
}

export async function cancelMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  reason: string;
  ipAddress?: string | null;
}): Promise<MerchantOrderDetailDto> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 2) {
    throw validationError("Cancellation reason is required");
  }

  const { dto, storeName } = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const now = new Date();
      const [order, store] = await Promise.all([
        tx.onlineOrder.findFirst({
          where: { id: params.orderId, storeId: params.storeId },
          include: ORDER_DETAIL_INCLUDE,
        }),
        tx.store.findUniqueOrThrow({ where: { id: params.storeId }, select: { name: true } }),
      ]);

      if (!order) throw notFoundError("Online order not found");
      if (
        order.saleId !== null ||
        order.orderStatus === "DELIVERED" ||
        order.orderStatus === "REJECTED" ||
        order.orderStatus === "CANCELLED"
      ) {
        throw conflictError(
          "CONFLICT",
          order.saleId !== null
            ? "Delivered orders with a finalized invoice must be reversed via the Refund workflow"
            : `Cannot cancel order in terminal "${order.orderStatus}" status`,
        );
      }

      await releaseOrderReservationsInTx(tx, {
        storeId: params.storeId,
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
          rejectionOrCancelReason: trimmedReason,
        },
      });

      await tx.onlineOrderEvent.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          orderId: order.id,
          actorType: "MERCHANT",
          actorUserId: params.actorUserId,
          fromStatus: order.orderStatus,
          toStatus: "CANCELLED",
          note: `Cancelled by store: ${trimmedReason}`,
        },
      });

      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "ONLINE_ORDER_UPDATED",
        entityType: "OnlineOrder",
        entityId: order.id,
        beforeJson: { orderStatus: order.orderStatus },
        afterJson: { orderStatus: "CANCELLED", reason: trimmedReason },
        reason: trimmedReason,
        ipAddress: params.ipAddress,
      });

      const refreshed = await tx.onlineOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });

      return { dto: mapMerchantOrderDetailDto(refreshed), storeName: store.name };
    },
  );

  await sendOrderStatusWhatsAppNotification({
    tenantId: params.tenantId,
    storeId: params.storeId,
    storeName,
    actorUserId: params.actorUserId,
    orderNumber: dto.orderNumber,
    recipientPhone: dto.customerPhone,
    statusLabel: "CANCELLED",
    grandTotal: dto.grandTotal,
    extraNote: `Reason: ${trimmedReason}`,
  });

  return dto;
}
