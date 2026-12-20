import type { Prisma } from "@prisma/client";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty, roundMoney, roundQty } from "@/shared/decimal/money";
import {
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { parseExpiryDateOrNull } from "@/modules/inventory/batch.service";
import type {
  CreatePurchaseOrderInput,
  ListPurchaseOrdersQuery,
  UpdatePurchaseOrderStatusInput,
} from "@/modules/purchases/po.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";

export async function createPurchaseOrder(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreatePurchaseOrderInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/purchase-orders",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const supplier = await tx.supplier.findFirst({
          where: { id: input.supplierId, storeId, isActive: true },
          select: { id: true, name: true },
        });
        if (!supplier) {
          throw notFoundError("Active supplier not found");
        }

        const expectedDate = parseExpiryDateOrNull(input.expectedDate);

        const productIds = Array.from(new Set(input.items.map((i) => i.productId)));
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, storeId, isActive: true },
          include: {
            productUnits: { select: { unitId: true } },
          },
        });

        const productMap = new Map(products.map((p) => [p.id, p]));

        for (const item of input.items) {
          const prod = productMap.get(item.productId);
          if (!prod) {
            throw validationError("One or more products were not found or inactive");
          }
          const hasUnit = prod.productUnits.some((u) => u.unitId === item.unitId);
          if (!hasUnit) {
            throw validationError(`Unit is not configured for product "${prod.name}"`);
          }
        }

        const poNumber = await nextDocumentNumber(tx, storeId, "PO");

        const created = await tx.purchaseOrder.create({
          data: {
            storeId,
            poNumber,
            supplierId: supplier.id,
            status: input.status,
            expectedDate,
            notes: input.notes?.trim() || null,
            createdByUserId: actorUserId,
            items: {
              create: input.items.map((i) => ({
                productId: i.productId,
                unitId: i.unitId,
                orderedQty: roundQty(i.orderedQty),
                receivedQty: 0,
                expectedUnitPrice: roundMoney(i.expectedUnitPrice),
              })),
            },
          },
          include: {
            supplier: { select: { id: true, name: true } },
            items: {
              include: {
                product: { select: { id: true, name: true, sku: true } },
                unit: { select: { id: true, symbol: true, name: true } },
              },
            },
          },
        });

        return {
          id: created.id,
          poNumber: created.poNumber,
          status: created.status,
          supplier: created.supplier,
          expectedDate: created.expectedDate
            ? created.expectedDate.toISOString().slice(0, 10)
            : null,
          notes: created.notes,
          items: created.items.map((i) => ({
            id: i.id,
            productId: i.productId,
            productName: i.product.name,
            sku: i.product.sku,
            unitId: i.unitId,
            unitSymbol: i.unit.symbol,
            orderedQty: formatFixedQty(i.orderedQty),
            receivedQty: formatFixedQty(i.receivedQty),
            expectedUnitPrice: formatFixedMoney(i.expectedUnitPrice),
          })),
          createdAt: created.createdAt.toISOString(),
        };
      },
    });
  });
}

export async function listPurchaseOrders(storeId: string, query: ListPurchaseOrdersQuery) {
  const where: Prisma.PurchaseOrderWhereInput = {
    storeId,
    ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    ...(query.status ? { status: query.status } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: { select: { id: true, name: true } },
        createdBy: { select: { fullName: true } },
        items: {
          include: {
            product: { select: { id: true, name: true, sku: true } },
            unit: { select: { id: true, symbol: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((po) => ({
      id: po.id,
      poNumber: po.poNumber,
      status: po.status,
      supplier: po.supplier,
      expectedDate: po.expectedDate ? po.expectedDate.toISOString().slice(0, 10) : null,
      notes: po.notes,
      createdByName: po.createdBy.fullName,
      items: po.items.map((i) => ({
        id: i.id,
        productId: i.productId,
        productName: i.product.name,
        sku: i.product.sku,
        unitId: i.unitId,
        unitSymbol: i.unit.symbol,
        orderedQty: formatFixedQty(i.orderedQty),
        receivedQty: formatFixedQty(i.receivedQty),
        expectedUnitPrice: formatFixedMoney(i.expectedUnitPrice),
      })),
      createdAt: po.createdAt.toISOString(),
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function transitionPurchaseOrderStatus(params: {
  storeId: string;
  purchaseOrderId: string;
  input: UpdatePurchaseOrderStatusInput;
}) {
  const { storeId, purchaseOrderId, input } = params;

  const po = await prisma.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, storeId },
    select: { id: true, poNumber: true, status: true },
  });

  if (!po) {
    throw notFoundError("Purchase order not found");
  }

  if (input.status === "ORDERED" && po.status !== "DRAFT") {
    throw conflictError("CONFLICT", `Only DRAFT purchase orders can move to ORDERED`);
  }

  if (input.status === "CANCELLED" && po.status !== "DRAFT" && po.status !== "ORDERED") {
    throw conflictError(
      "CONFLICT",
      `Purchase order ${po.poNumber} in status ${po.status} cannot be cancelled`,
    );
  }

  const updated = await prisma.purchaseOrder.update({
    where: { id: po.id },
    data: { status: input.status },
    select: { id: true, poNumber: true, status: true, updatedAt: true },
  });

  return {
    id: updated.id,
    poNumber: updated.poNumber,
    status: updated.status,
    updatedAt: updated.updatedAt.toISOString(),
  };
}
