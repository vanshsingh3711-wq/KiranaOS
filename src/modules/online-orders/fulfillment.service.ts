import type { SalePaymentMethod } from "@prisma/client";
import { z } from "zod";
import { recordAuditLog } from "@/modules/audit/audit.service";
import {
  mapMerchantOrderDetailDto,
  ORDER_DETAIL_INCLUDE,
  type MerchantOrderDetailDto,
} from "@/modules/online-orders/merchant-orders.service";
import { consumeOrderReservationsInTx } from "@/modules/online-store/reservation.service";
import { finalizeSaleInTx } from "@/modules/pos/sale.service";
import { voidCompletedSaleInTx } from "@/modules/pos/void.service";
import { sendOrderStatusWhatsAppNotification } from "@/modules/whatsapp/whatsapp.service";
import { withTenantTx } from "@/shared/db/tenant-tx";
import { formatFixedMoney, roundMoney } from "@/shared/decimal/money";
import {
  conflictError,
  DomainError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";

export const deliverOrderSchema = z.object({
  paymentChannel: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).default("CASH"),
  referenceNumber: z
    .string()
    .trim()
    .max(64)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  amount: z
    .union([z.string(), z.number()])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      return typeof v === "number" ? String(v) : v.trim();
    })
    .refine((v) => v === undefined || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0), {
      message: "Collected amount must be a valid positive rupee amount",
    }),
  notes: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export const refundOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(2, "Provide a brief refund reason")
    .max(300),
});

export type DeliverOrderInput = z.infer<typeof deliverOrderSchema>;
export type RefundOrderInput = z.infer<typeof refundOrderSchema>;

/**
 * Atomically fulfills an online order (`READY_FOR_PICKUP | DISPATCHED -> DELIVERED`):
 * 1. Consumes active `InventoryReservation` holds (`CONSUMED`, decrements `reservedQty` once)
 * 2. Invokes `finalizeSaleInTx()` inside the exact same transaction (`SALE_OUT` deducts `onHandQty` ONCE,
 *    generates invoice #, records Cashbook IN + balanced GL Revenue/GST/COGS/Cash entries)
 * 3. Links `OnlineOrder.saleId`, marks `paymentStatus = PAID`, records `OnlineOrderPayment` & `AuditLog`
 */
export async function deliverMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: DeliverOrderInput;
  ipAddress?: string | null;
}): Promise<{ order: MerchantOrderDetailDto; replayed: boolean; statusCode: number }> {
  const txResult = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const store = await tx.store.findUniqueOrThrow({
        where: { id: params.storeId },
        select: { name: true },
      });

      const idempRes = await withIdempotency<MerchantOrderDetailDto>(tx, {
        storeId: params.storeId,
        key: params.idempotencyKey,
        endpoint: `POST:/api/v1/online-orders/${params.orderId}/deliver`,
        payload: {
          orderId: params.orderId,
          paymentChannel: params.input.paymentChannel,
          referenceNumber: params.input.referenceNumber ?? null,
          amount: params.input.amount ?? null,
          notes: params.input.notes ?? null,
        },
        statusCode: 200,
        execute: async () => {
          const now = new Date();
          const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "OnlineOrder"
            WHERE "id" = ${params.orderId}::uuid AND "storeId" = ${params.storeId}::uuid
            FOR UPDATE
          `;
          if (!lockedRows[0]) {
            throw notFoundError("Online order not found");
          }

          const order = await tx.onlineOrder.findUniqueOrThrow({
            where: { id: params.orderId },
            include: ORDER_DETAIL_INCLUDE,
          });

          if (order.saleId !== null || order.orderStatus === "DELIVERED") {
            throw conflictError("CONFLICT", "This online order has already been delivered and billed");
          }
          if (order.orderStatus !== "READY_FOR_PICKUP" && order.orderStatus !== "DISPATCHED") {
            throw conflictError(
              "CONFLICT",
              `Order must be READY_FOR_PICKUP or DISPATCHED before delivery completion (current: ${order.orderStatus})`,
            );
          }
          if (order.requiresCustomerApproval) {
            throw new DomainError(
              "APPROVAL_REQUIRED",
              "Customer must approve the adjusted order total before delivery completion",
              409,
            );
          }

          const activeItems = order.items.filter(
            (i) => i.status !== "OUT_OF_STOCK" && i.status !== "CANCELLED",
          );
          if (activeItems.length === 0) {
            throw validationError("Cannot fulfill an order with zero active items");
          }

          const expectedTotal = roundMoney(order.grandTotal.toFixed(2));
          if (params.input.amount !== undefined) {
            const supplied = roundMoney(params.input.amount);
            if (!supplied.equals(expectedTotal)) {
              throw validationError(
                `Collected payment (₹${formatFixedMoney(supplied)}) must equal order grand total (₹${formatFixedMoney(expectedTotal)})`,
              );
            }
          }

          // Step 1: Consume InventoryReservation holds BEFORE finalizeSaleInTx calls deductStock()
          await consumeOrderReservationsInTx(tx, {
            storeId: params.storeId,
            orderId: order.id,
            consumedAt: now,
          });

          // Step 2: Issue canonical Sale invoice, deduct onHandQty ONCE, record Cashbook + GL
          const deliveryFeeDec = roundMoney(order.deliveryFee.toFixed(2));
          const createdSale = await finalizeSaleInTx(tx, {
            storeId: params.storeId,
            actorUserId: params.actorUserId,
            customerId: null, // Privacy rule: online orders do not auto-link into Udhaar khata
            overrideCreditLimit: false,
            billDiscountAmount: 0,
            applyRoundOff: false,
            extraRevenueCharge: deliveryFeeDec.greaterThan(0)
              ? { amount: deliveryFeeDec, label: "delivery fee" }
              : undefined,
            ignoreReservedQtyForStock: true,
            saleSourceLabel: "Online Order",
            notes: params.input.notes
              ? `Online Order ${order.orderNumber} — ${params.input.notes}`
              : `Online Order ${order.orderNumber} (${order.fulfillmentType})`,
            items: activeItems.map((it) => ({
              productId: it.substituteProductId ?? it.productId,
              unitId: it.unitId,
              unitQty: it.actualUnitQty,
              unitPrice: it.unitPrice,
              lineDiscountAmount: 0,
            })),
            payments: [
              {
                paymentMethod: params.input.paymentChannel as SalePaymentMethod,
                amount: expectedTotal,
                referenceNumber: params.input.referenceNumber ?? null,
              },
            ],
            creditAmount: 0,
            ipAddress: params.ipAddress,
          });

          // Step 3: Update OnlineOrder, OnlineOrderPayment, Event & AuditLog
          await tx.onlineOrder.update({
            where: { id: order.id },
            data: {
              orderStatus: "DELIVERED",
              paymentStatus: "PAID",
              deliveredAt: now,
              saleId: createdSale.id,
            },
          });

          await tx.onlineOrderPayment.create({
            data: {
              tenantId: params.tenantId,
              storeId: params.storeId,
              orderId: order.id,
              paymentMethod: order.paymentMethod,
              paymentStatus: "PAID",
              amount: expectedTotal,
              provider: `STORE_${params.input.paymentChannel}`,
              referenceNumber: params.input.referenceNumber ?? null,
              collectedByUserId: params.actorUserId,
              paidAt: now,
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
              toStatus: "DELIVERED",
              note: `Delivered & settled via ${params.input.paymentChannel} (Invoice ${createdSale.invoiceNumber})`,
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
              paymentStatus: order.paymentStatus,
              saleId: null,
            },
            afterJson: {
              orderStatus: "DELIVERED",
              paymentStatus: "PAID",
              saleId: createdSale.id,
              invoiceNumber: createdSale.invoiceNumber,
            },
            ipAddress: params.ipAddress,
          });

          const refreshed = await tx.onlineOrder.findUniqueOrThrow({
            where: { id: order.id },
            include: ORDER_DETAIL_INCLUDE,
          });
          return mapMerchantOrderDetailDto(refreshed);
        },
      });

      return { idempRes, storeName: store.name };
    },
  );

  if (!txResult.idempRes.replayed) {
    await sendOrderStatusWhatsAppNotification({
      tenantId: params.tenantId,
      storeId: params.storeId,
      storeName: txResult.storeName,
      actorUserId: params.actorUserId,
      orderNumber: txResult.idempRes.data.orderNumber,
      recipientPhone: txResult.idempRes.data.customerPhone,
      statusLabel: "DELIVERED & PAID",
      grandTotal: txResult.idempRes.data.grandTotal,
      extraNote: `Thank you! Settled via ${params.input.paymentChannel}.`,
    });
  }

  return {
    order: txResult.idempRes.data,
    replayed: txResult.idempRes.replayed,
    statusCode: txResult.idempRes.statusCode,
  };
}

/**
 * Refunds and voids a delivered online order inside a single transaction by calling `voidCompletedSaleInTx()`
 * (mirror GL reversal, Cashbook OUT refund, and frozen-WAC stock restoration) and updating OnlineOrder states.
 */
export async function refundMerchantOrder(params: {
  tenantId: string;
  storeId: string;
  orderId: string;
  actorUserId: string;
  idempotencyKey: string;
  reason: string;
  ipAddress?: string | null;
}): Promise<{ order: MerchantOrderDetailDto; replayed: boolean; statusCode: number }> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 2) {
    throw validationError("Refund reason is required");
  }

  const txResult = await withTenantTx(
    { tenantId: params.tenantId, storeId: params.storeId },
    async (tx) => {
      const store = await tx.store.findUniqueOrThrow({
        where: { id: params.storeId },
        select: { name: true },
      });

      const idempRes = await withIdempotency<MerchantOrderDetailDto>(tx, {
        storeId: params.storeId,
        key: params.idempotencyKey,
        endpoint: `POST:/api/v1/online-orders/${params.orderId}/refund`,
        payload: {
          orderId: params.orderId,
          reason: trimmedReason,
        },
        statusCode: 200,
        execute: async () => {
          const now = new Date();
          const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "OnlineOrder"
            WHERE "id" = ${params.orderId}::uuid AND "storeId" = ${params.storeId}::uuid
            FOR UPDATE
          `;
          if (!lockedRows[0]) {
            throw notFoundError("Online order not found");
          }

          const order = await tx.onlineOrder.findUniqueOrThrow({
            where: { id: params.orderId },
            include: ORDER_DETAIL_INCLUDE,
          });

          if (order.paymentStatus === "REFUNDED") {
            throw conflictError("CONFLICT", "This online order has already been refunded");
          }
          if (order.orderStatus !== "DELIVERED" || !order.saleId) {
            throw conflictError(
              "CONFLICT",
              "Only delivered orders with a completed invoice can be refunded; cancel unfulfilled orders directly instead.",
            );
          }

          const voidRes = await voidCompletedSaleInTx(tx, {
            storeId: params.storeId,
            saleId: order.saleId,
            actorUserId: params.actorUserId,
            reason: `Online order ${order.orderNumber} refund: ${trimmedReason}`,
            ipAddress: params.ipAddress,
          });

          await tx.onlineOrder.update({
            where: { id: order.id },
            data: {
              orderStatus: "CANCELLED",
              paymentStatus: "REFUNDED",
              cancelledAt: now,
              rejectionOrCancelReason: trimmedReason,
            },
          });

          const refundAmt = roundMoney(order.grandTotal.toFixed(2));
          await tx.onlineOrderPayment.create({
            data: {
              tenantId: params.tenantId,
              storeId: params.storeId,
              orderId: order.id,
              paymentMethod: order.paymentMethod,
              paymentStatus: "REFUNDED",
              amount: refundAmt,
              refundedAmount: refundAmt,
              referenceNumber: voidRes.invoiceNumber,
              collectedByUserId: params.actorUserId,
              paidAt: now,
            },
          });

          await tx.onlineOrderEvent.create({
            data: {
              tenantId: params.tenantId,
              storeId: params.storeId,
              orderId: order.id,
              actorType: "MERCHANT",
              actorUserId: params.actorUserId,
              fromStatus: "DELIVERED",
              toStatus: "CANCELLED",
              note: `Refunded ₹${formatFixedMoney(refundAmt)} & voided invoice ${voidRes.invoiceNumber}: ${trimmedReason}`,
            },
          });

          await recordAuditLog(tx, {
            storeId: params.storeId,
            actorUserId: params.actorUserId,
            action: "ONLINE_ORDER_UPDATED",
            entityType: "OnlineOrder",
            entityId: order.id,
            beforeJson: {
              orderStatus: "DELIVERED",
              paymentStatus: order.paymentStatus,
              saleId: order.saleId,
            },
            afterJson: {
              orderStatus: "CANCELLED",
              paymentStatus: "REFUNDED",
              voidedInvoiceNumber: voidRes.invoiceNumber,
            },
            reason: trimmedReason,
            ipAddress: params.ipAddress,
          });

          const refreshed = await tx.onlineOrder.findUniqueOrThrow({
            where: { id: order.id },
            include: ORDER_DETAIL_INCLUDE,
          });
          return mapMerchantOrderDetailDto(refreshed);
        },
      });

      return { idempRes, storeName: store.name };
    },
  );

  if (!txResult.idempRes.replayed) {
    await sendOrderStatusWhatsAppNotification({
      tenantId: params.tenantId,
      storeId: params.storeId,
      storeName: txResult.storeName,
      actorUserId: params.actorUserId,
      orderNumber: txResult.idempRes.data.orderNumber,
      recipientPhone: txResult.idempRes.data.customerPhone,
      statusLabel: "REFUNDED & CANCELLED",
      grandTotal: txResult.idempRes.data.grandTotal,
      extraNote: `Refund reason: ${trimmedReason}`,
    });
  }

  return {
    order: txResult.idempRes.data,
    replayed: txResult.idempRes.replayed,
    statusCode: txResult.idempRes.statusCode,
  };
}
