import type {
  FulfillmentType,
  OnlineOrderStatus,
  OnlinePaymentMethod,
  OnlinePaymentStatus,
} from "@prisma/client";
import { z } from "zod";
import { loadCartDtoInTx } from "@/modules/online-store/cart.service";
import {
  expireStaleStoreReservationsInTx,
  reserveStockForOrderInTx,
} from "@/modules/online-store/reservation.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { nextDocumentNumber } from "@/modules/store/sequence";
import { withTenantTx } from "@/shared/db/tenant-tx";
import { formatFixedMoney, formatFixedQty, roundMoney, toDecimal } from "@/shared/decimal/money";
import {
  businessRuleError,
  DomainError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";

export const checkoutSchema = z
  .object({
    fulfillmentType: z.enum(["DELIVERY", "PICKUP"]),
    addressId: z.string().uuid("Select a valid delivery address").optional(),
    paymentMethod: z.enum(["COD", "PAY_AT_STORE"]),
    notes: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
  })
  .superRefine((val, ctx) => {
    if (val.fulfillmentType === "DELIVERY" && !val.addressId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["addressId"],
        message: "Select a delivery address for Home Delivery orders",
      });
    }
  });

export type CheckoutInput = z.infer<typeof checkoutSchema>;

export interface OnlineOrderItemDto {
  id: string;
  productId: string;
  unitId: string;
  productName: string;
  unitSymbol: string;
  orderedUnitQty: string;
  orderedBaseQty: string;
  unitPrice: string;
  taxAmount: string;
  lineTotal: string;
}

export interface OnlineOrderDto {
  id: string;
  orderNumber: string;
  storeId: string;
  storeSlug: string;
  fulfillmentType: FulfillmentType;
  orderStatus: OnlineOrderStatus;
  paymentMethod: OnlinePaymentMethod;
  paymentStatus: OnlinePaymentStatus;
  subtotalGross: string;
  discountAmount: string;
  taxAmount: string;
  deliveryFee: string;
  grandTotal: string;
  customerNotes: string | null;
  deliveryPincode: string | null;
  deliveryAddress: Record<string, unknown> | null;
  reservationExpiresAt: string | null;
  createdAt: string;
  items: OnlineOrderItemDto[];
}

/**
 * Converts the authenticated customer's active store cart into a `PENDING` `OnlineOrder`
 * under strict PostgreSQL RLS, idempotency protection, server-side pricing, and atomic
 * ascending-productId `InventoryBalance` row locking + `InventoryReservation`.
 */
export async function checkoutStorefrontCart(params: {
  slug: string;
  customerAccountId: string;
  idempotencyKey: string;
  input: CheckoutInput;
}): Promise<{ order: OnlineOrderDto; replayed: boolean; statusCode: number }> {
  const store = await resolvePublicStoreBySlug(params.slug);
  if (!store) {
    throw notFoundError("Online storefront not found or unavailable");
  }

  return withTenantTx({ tenantId: store.tenantId, storeId: store.storeId }, async (tx) => {
    const idempResult = await withIdempotency<OnlineOrderDto>(tx, {
      storeId: store.storeId,
      key: params.idempotencyKey,
      endpoint: "POST:/api/public/store/[slug]/checkout",
      payload: {
        customerAccountId: params.customerAccountId,
        fulfillmentType: params.input.fulfillmentType,
        addressId: params.input.addressId ?? null,
        paymentMethod: params.input.paymentMethod,
        notes: params.input.notes ?? null,
      },
      statusCode: 201,
      execute: async () => {
        const now = new Date();

        // Opportunistically release any expired PENDING orders before validating stock
        await expireStaleStoreReservationsInTx(tx, {
          tenantId: store.tenantId,
          storeId: store.storeId,
          now,
        });

        const [storeConfig, tenantSettings] = await Promise.all([
          tx.store.findUniqueOrThrow({
            where: { id: store.storeId },
            select: {
              onlineOrderingEnabled: true,
              deliveryEnabled: true,
              pickupEnabled: true,
              serviceablePincodes: true,
              deliveryFee: true,
              freeDeliveryAbove: true,
              minOrderAmount: true,
            },
          }),
          tx.tenantSettings.findUnique({
            where: { tenantId: store.tenantId },
            select: { reservationTtlMinutes: true },
          }),
        ]);

        if (!storeConfig.onlineOrderingEnabled) {
          throw new DomainError(
            "ONLINE_ORDERING_DISABLED",
            "Online ordering is currently paused for this store",
            403,
          );
        }

        if (params.input.fulfillmentType === "DELIVERY") {
          if (!storeConfig.deliveryEnabled) {
            throw validationError("Home delivery is currently disabled for this store");
          }
          if (params.input.paymentMethod === "PAY_AT_STORE") {
            throw validationError("Select Cash on Delivery (COD) for home delivery orders");
          }
        } else {
          if (!storeConfig.pickupEnabled) {
            throw validationError("Store pickup is currently disabled for this store");
          }
        }

        const cart = await loadCartDtoInTx(tx, store, {
          customerAccountId: params.customerAccountId,
        });

        if (!cart.cartId || cart.items.length === 0) {
          throw validationError("Your cart is empty. Add items before placing an order.");
        }

        for (const item of cart.items) {
          if (item.warning && item.warning.includes("no longer available")) {
            throw businessRuleError("VALIDATION_ERROR", `${item.productName}: ${item.warning}`);
          }
          if (item.warning && item.warning.includes("max order limit")) {
            throw businessRuleError("VALIDATION_ERROR", `${item.productName}: ${item.warning}`);
          }
        }

        const itemsSubtotal = roundMoney(cart.itemsSubtotal);
        const minOrderDec = roundMoney(storeConfig.minOrderAmount.toFixed(2));
        if (itemsSubtotal.lessThan(minOrderDec)) {
          throw new DomainError(
            "MIN_ORDER_NOT_MET",
            `Minimum order value is ₹${formatFixedMoney(minOrderDec)} (current cart ₹${formatFixedMoney(itemsSubtotal)})`,
            400,
            {
              minOrderAmount: formatFixedMoney(minOrderDec),
              itemsSubtotal: formatFixedMoney(itemsSubtotal),
            },
          );
        }

        let deliveryAddressJson: Record<string, string | null> | null = null;
        let deliveryPincode: string | null = null;

        if (params.input.fulfillmentType === "DELIVERY") {
          const addr = await tx.customerAddress.findFirst({
            where: {
              id: params.input.addressId!,
              customerAccountId: params.customerAccountId,
            },
          });
          if (!addr) {
            throw notFoundError("Selected delivery address was not found");
          }

          if (
            storeConfig.serviceablePincodes.length > 0 &&
            !storeConfig.serviceablePincodes.includes(addr.pincode)
          ) {
            throw new DomainError(
              "PINCODE_NOT_SERVICEABLE",
              `Sorry, delivery is not available for pincode ${addr.pincode}`,
              400,
              {
                pincode: addr.pincode,
                serviceablePincodes: storeConfig.serviceablePincodes,
              },
            );
          }

          deliveryPincode = addr.pincode;
          deliveryAddressJson = {
            id: addr.id,
            label: addr.label,
            recipientName: addr.recipientName,
            phone: addr.phone,
            line1: addr.line1,
            line2: addr.line2,
            landmark: addr.landmark,
            city: addr.city,
            pincode: addr.pincode,
          };
        }

        const freeAboveDec = storeConfig.freeDeliveryAbove
          ? roundMoney(storeConfig.freeDeliveryAbove.toFixed(2))
          : null;
        const deliveryFee =
          params.input.fulfillmentType === "PICKUP"
            ? toDecimal(0)
            : freeAboveDec !== null && itemsSubtotal.greaterThanOrEqualTo(freeAboveDec)
              ? toDecimal(0)
              : roundMoney(storeConfig.deliveryFee.toFixed(2));

        const grandTotal = roundMoney(itemsSubtotal.plus(deliveryFee));
        const ttlMins = Math.max(5, tenantSettings?.reservationTtlMinutes ?? 30);
        const expiresAt = new Date(now.getTime() + ttlMins * 60 * 1000);
        const orderNumber = await nextDocumentNumber(tx, store.storeId, "ONLINE_ORDER", now);

        const createdOrder = await tx.onlineOrder.create({
          data: {
            tenantId: store.tenantId,
            storeId: store.storeId,
            orderNumber,
            customerAccountId: params.customerAccountId,
            fulfillmentType: params.input.fulfillmentType,
            orderStatus: "PENDING",
            paymentMethod: params.input.paymentMethod,
            paymentStatus: "UNPAID",
            subtotalGross: itemsSubtotal,
            discountAmount: toDecimal(0),
            taxAmount: roundMoney(cart.taxAmount),
            deliveryFee,
            grandTotal,
            customerNotes: params.input.notes ?? null,
            deliveryAddressJson: deliveryAddressJson ?? undefined,
            deliveryPincode,
          },
        });

        const createdItems = [];
        for (const item of cart.items) {
          const createdItem = await tx.onlineOrderItem.create({
            data: {
              tenantId: store.tenantId,
              storeId: store.storeId,
              orderId: createdOrder.id,
              productId: item.productId,
              unitId: item.unitId,
              productNameSnapshot: item.productName,
              unitSymbolSnapshot: item.unitSymbol,
              orderedUnitQty: item.unitQty,
              actualUnitQty: item.unitQty,
              conversionFactor: item.conversionFactor,
              orderedBaseQty: item.baseQty,
              actualBaseQty: item.baseQty,
              unitPrice: item.unitPrice,
              taxModeSnapshot: item.taxMode,
              gstRate: item.gstRate,
              taxAmount: item.taxAmount,
              lineTotal: item.lineTotal,
              status: "ORDERED",
            },
          });
          createdItems.push(createdItem);
        }

        // Lock InventoryBalance in ascending productId order, validate unreserved stock, and reserve
        await reserveStockForOrderInTx(tx, {
          tenantId: store.tenantId,
          storeId: store.storeId,
          orderId: createdOrder.id,
          expiresAt,
          items: cart.items.map((item) => ({
            productId: item.productId,
            productName: item.productName,
            qtyBase: item.baseQty,
          })),
        });

        await tx.onlineOrderEvent.create({
          data: {
            tenantId: store.tenantId,
            storeId: store.storeId,
            orderId: createdOrder.id,
            actorType: "CUSTOMER",
            customerAccountId: params.customerAccountId,
            fromStatus: null,
            toStatus: "PENDING",
            note: `Order placed via storefront (${params.input.fulfillmentType}, ${params.input.paymentMethod})`,
          },
        });

        await tx.onlineCartItem.deleteMany({
          where: { cartId: cart.cartId, storeId: store.storeId },
        });
        await tx.onlineCart.delete({
          where: { id: cart.cartId },
        });

        return {
          id: createdOrder.id,
          orderNumber: createdOrder.orderNumber,
          storeId: createdOrder.storeId,
          storeSlug: store.dto.slug,
          fulfillmentType: createdOrder.fulfillmentType,
          orderStatus: createdOrder.orderStatus,
          paymentMethod: createdOrder.paymentMethod,
          paymentStatus: createdOrder.paymentStatus,
          subtotalGross: formatFixedMoney(createdOrder.subtotalGross),
          discountAmount: formatFixedMoney(createdOrder.discountAmount),
          taxAmount: formatFixedMoney(createdOrder.taxAmount),
          deliveryFee: formatFixedMoney(createdOrder.deliveryFee),
          grandTotal: formatFixedMoney(createdOrder.grandTotal),
          customerNotes: createdOrder.customerNotes,
          deliveryPincode: createdOrder.deliveryPincode,
          deliveryAddress: (createdOrder.deliveryAddressJson as Record<string, unknown> | null) ?? null,
          reservationExpiresAt: expiresAt.toISOString(),
          createdAt: createdOrder.createdAt.toISOString(),
          items: createdItems.map((ci) => ({
            id: ci.id,
            productId: ci.productId,
            unitId: ci.unitId,
            productName: ci.productNameSnapshot,
            unitSymbol: ci.unitSymbolSnapshot,
            orderedUnitQty: formatFixedQty(ci.orderedUnitQty),
            orderedBaseQty: formatFixedQty(ci.orderedBaseQty),
            unitPrice: formatFixedMoney(ci.unitPrice),
            taxAmount: formatFixedMoney(ci.taxAmount),
            lineTotal: formatFixedMoney(ci.lineTotal),
          })),
        };
      },
    });

    return {
      order: idempResult.data,
      replayed: idempResult.replayed,
      statusCode: idempResult.statusCode,
    };
  });
}
