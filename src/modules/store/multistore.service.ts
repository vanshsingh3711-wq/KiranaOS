import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  formatFixedQty,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import {
  businessRuleError,
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { seedStoreDefaults } from "@/modules/accounting/coa-seed";
import { computePeriodStatement } from "@/modules/accounting/pnl.service";
import { resolvePnlDateWindows } from "@/modules/accounting/pnl.math";
import { deductStock, increaseStock } from "@/modules/inventory/inventory.service";
import { nextDocumentNumber } from "@/modules/store/sequence";

export const createBranchStoreSchema = z.object({
  name: z.string().trim().min(2, "Branch store name is required").max(160),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,24}$/, "Code must be 3-24 uppercase alphanumeric chars")
    .optional(),
  address: z.string().trim().max(400).optional().nullable(),
  phone: z.string().trim().max(32).optional().nullable(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Invalid GSTIN format")
    .optional()
    .nullable(),
  gstRegistrationType: z
    .enum(["UNREGISTERED", "COMPOSITION", "REGULAR"])
    .optional()
    .default("UNREGISTERED"),
  allowNegativeStock: z.boolean().optional().default(false),
});

export const switchStoreSchema = z.object({
  targetStoreId: z.string().uuid(),
});

export const interStoreTransferSchema = z
  .object({
    sourceStoreId: z.string().uuid(),
    destinationStoreId: z.string().uuid(),
    notes: z.string().trim().max(500).optional().nullable(),
    items: z
      .array(
        z.object({
          sourceProductId: z.string().uuid(),
          qtyBase: z
            .union([z.string(), z.number()])
            .transform((val) => (typeof val === "number" ? String(val) : val.trim()))
            .refine((val) => /^\d+(\.\d{1,3})?$/.test(val) && Number(val) > 0, {
              message: "Transfer quantity must be positive",
            }),
        }),
      )
      .min(1, "Add at least one SKU to transfer")
      .max(100),
  })
  .superRefine((val, ctx) => {
    if (val.sourceStoreId === val.destinationStoreId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destinationStoreId"],
        message: "Source and destination branch stores must be different",
      });
    }
  });

export interface BranchMetricsSummary {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  gstin: string | null;
  gstRegistrationType: string;
  isActive: boolean;
  isCurrent: boolean;
  mtdNetRevenue: string;
  mtdGrossProfit: string;
  mtdNetProfit: string;
  inventoryAssetValue: string;
  activeSkuCount: number;
  lowStockCount: number;
  customerReceivables: string;
  supplierPayables: string;
}

export interface ConsolidatedBusinessHub {
  businessId: string;
  businessName: string;
  activeStoreId: string;
  totals: {
    branchCount: number;
    mtdNetRevenue: string;
    mtdGrossProfit: string;
    mtdNetProfit: string;
    inventoryAssetValue: string;
    customerReceivables: string;
    supplierPayables: string;
  };
  branches: BranchMetricsSummary[];
}

function buildBranchSlug(name: string, code: string): string {
  const cleaned = `${name}-${code}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : `branch-${randomUUID().slice(0, 8)}`;
}

export async function getConsolidatedBusinessHub(
  currentStoreId: string,
  expectedTenantId?: string,
): Promise<ConsolidatedBusinessHub> {
  const currentStore = await prisma.store.findUniqueOrThrow({
    where: { id: currentStoreId },
    include: { business: { select: { id: true, name: true } } },
  });
  if (expectedTenantId && currentStore.businessId !== expectedTenantId) {
    throw notFoundError("Active store not found in your business");
  }

  const stores = await prisma.store.findMany({
    where: { businessId: currentStore.businessId },
    orderBy: [{ createdAt: "asc" }],
  });

  const branches: BranchMetricsSummary[] = [];
  let totRev = toDecimal(0);
  let totGp = toDecimal(0);
  let totNp = toDecimal(0);
  let totInv = toDecimal(0);
  let totAr = toDecimal(0);
  let totAp = toDecimal(0);

  for (const s of stores) {
    const win = resolvePnlDateWindows({ preset: "this_month", timeZone: s.timezone });
    const stmt = await computePeriodStatement(s.id, win.current.startUtc, win.current.endUtc);

    const invAgg = await prisma.inventoryBalance.aggregate({
      where: { storeId: s.id },
      _sum: { inventoryAssetValue: true },
    });
    const products = await prisma.product.findMany({
      where: { storeId: s.id, isActive: true },
      select: { minStockLevel: true, inventoryBalance: { select: { onHandQty: true } } },
    });
    const lowStockCount = products.filter(
      (p) => Number(p.inventoryBalance?.onHandQty ?? 0) <= Number(p.minStockLevel),
    ).length;

    const arAgg = await prisma.customer.aggregate({
      where: { storeId: s.id, isActive: true },
      _sum: { currentBalance: true },
    });
    const apAgg = await prisma.supplier.aggregate({
      where: { storeId: s.id, isActive: true },
      _sum: { currentPayableBalance: true },
    });

    const invVal = roundMoney(toDecimal(invAgg._sum.inventoryAssetValue ?? 0));
    const arVal = roundMoney(toDecimal(arAgg._sum.currentBalance ?? 0));
    const apVal = roundMoney(toDecimal(apAgg._sum.currentPayableBalance ?? 0));

    totRev = totRev.plus(toDecimal(stmt.netRevenue));
    totGp = totGp.plus(toDecimal(stmt.grossProfit));
    totNp = totNp.plus(toDecimal(stmt.netOperatingProfit));
    totInv = totInv.plus(invVal);
    totAr = totAr.plus(arVal);
    totAp = totAp.plus(apVal);

    branches.push({
      id: s.id,
      name: s.name,
      code: s.code,
      address: s.address,
      phone: s.phone,
      gstin: s.gstin,
      gstRegistrationType: s.gstRegistrationType,
      isActive: s.isActive,
      isCurrent: s.id === currentStoreId,
      mtdNetRevenue: stmt.netRevenue,
      mtdGrossProfit: stmt.grossProfit,
      mtdNetProfit: stmt.netOperatingProfit,
      inventoryAssetValue: formatFixedMoney(invVal),
      activeSkuCount: products.length,
      lowStockCount,
      customerReceivables: formatFixedMoney(arVal),
      supplierPayables: formatFixedMoney(apVal),
    });
  }

  return {
    businessId: currentStore.business.id,
    businessName: currentStore.business.name,
    activeStoreId: currentStoreId,
    totals: {
      branchCount: branches.length,
      mtdNetRevenue: formatFixedMoney(roundMoney(totRev)),
      mtdGrossProfit: formatFixedMoney(roundMoney(totGp)),
      mtdNetProfit: formatFixedMoney(roundMoney(totNp)),
      inventoryAssetValue: formatFixedMoney(roundMoney(totInv)),
      customerReceivables: formatFixedMoney(roundMoney(totAr)),
      supplierPayables: formatFixedMoney(roundMoney(totAp)),
    },
    branches,
  };
}

export async function createBranchStore(params: {
  currentStoreId: string;
  tenantId?: string;
  actorUserId?: string;
  idempotencyKey: string;
  input: z.infer<typeof createBranchStoreSchema>;
}) {
  const current = await prisma.store.findUniqueOrThrow({
    where: { id: params.currentStoreId },
    select: { businessId: true, timezone: true, currency: true, defaultLocale: true },
  });
  if (params.tenantId && current.businessId !== params.tenantId) {
    throw notFoundError("Active store not found in your business");
  }

  const code =
    params.input.code ||
    `BR-${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId: params.currentStoreId,
      key: params.idempotencyKey,
      endpoint: "POST:/api/v1/stores",
      payload: params.input,
      statusCode: 201,
      execute: async () => {
        const maxStoresEnt = await tx.featureEntitlement.findUnique({
          where: {
            tenantId_featureKey: {
              tenantId: current.businessId,
              featureKey: "max_stores",
            },
          },
          select: { enabled: true, limitValue: true },
        });
        if (maxStoresEnt && !maxStoresEnt.enabled) {
          throw forbiddenError("Multi-branch store creation is disabled on your current plan");
        }
        if (maxStoresEnt && maxStoresEnt.limitValue !== null) {
          const existingCount = await tx.store.count({
            where: { businessId: current.businessId },
          });
          if (existingCount >= maxStoresEnt.limitValue) {
            throw forbiddenError(
              `Branch limit (${maxStoresEnt.limitValue}) reached for your current plan.`,
            );
          }
        }

        const existingCode = await tx.store.findUnique({ where: { code } });
        if (existingCode) {
          throw conflictError("CONFLICT", `Store code "${code}" is already in use`);
        }

        const created = await tx.store.create({
          data: {
            businessId: current.businessId,
            name: params.input.name,
            code,
            slug: buildBranchSlug(params.input.name, code),
            address: params.input.address ?? null,
            phone: params.input.phone ?? null,
            gstin: params.input.gstin ?? null,
            gstRegistrationType: params.input.gstRegistrationType,
            currency: current.currency,
            timezone: current.timezone,
            defaultLocale: current.defaultLocale,
            allowNegativeStock: params.input.allowNegativeStock,
            isActive: true,
          },
        });

        await seedStoreDefaults(tx, created.id);

        if (params.actorUserId) {
          const membership = await tx.userMembership.findUnique({
            where: {
              tenantId_userId: {
                tenantId: current.businessId,
                userId: params.actorUserId,
              },
            },
            select: { id: true },
          });
          if (membership) {
            await tx.storeMembership.upsert({
              where: {
                membershipId_storeId: {
                  membershipId: membership.id,
                  storeId: created.id,
                },
              },
              update: { isActive: true },
              create: {
                tenantId: current.businessId,
                membershipId: membership.id,
                storeId: created.id,
                isActive: true,
              },
            });
          }
        }

        return created;
      },
    });
  });
}

export async function switchSessionStore(params: {
  sessionId: string;
  userId?: string;
  tenantId?: string;
  role: string;
  currentStoreId: string;
  targetStoreId: string;
}) {
  if (params.role !== "OWNER") {
    throw forbiddenError("Only Business Owners can switch between branch stores");
  }

  const [current, target] = await Promise.all([
    prisma.store.findUniqueOrThrow({
      where: { id: params.currentStoreId },
      select: { businessId: true },
    }),
    prisma.store.findUnique({
      where: { id: params.targetStoreId },
      select: {
        id: true,
        name: true,
        code: true,
        businessId: true,
        isActive: true,
        business: { select: { status: true } },
      },
    }),
  ]);

  if (
    !target ||
    target.businessId !== current.businessId ||
    (params.tenantId && target.businessId !== params.tenantId) ||
    !target.isActive ||
    target.business.status !== "ACTIVE"
  ) {
    throw notFoundError("Active target branch store not found in your business");
  }

  if (params.userId) {
    const membership = await prisma.userMembership.findUnique({
      where: {
        tenantId_userId: {
          tenantId: target.businessId,
          userId: params.userId,
        },
      },
      include: {
        storeMemberships: {
          where: { storeId: target.id },
        },
      },
    });
    const storeGrant = membership?.storeMemberships[0];
    if (!membership || !membership.isActive || (storeGrant && !storeGrant.isActive)) {
      throw forbiddenError("Your membership does not permit switching to this store");
    }
  }

  await prisma.session.updateMany({
    where: {
      id: params.sessionId,
      tenantId: target.businessId,
      revokedAt: null,
    },
    data: { storeId: target.id },
  });

  return {
    id: target.id,
    name: target.name,
    code: target.code,
    businessId: target.businessId,
    isActive: target.isActive,
  };
}

async function ensureInterBranchClearingAccount(tx: DbTransactionClient, storeId: string) {
  await tx.account.upsert({
    where: { storeId_code: { storeId, code: "3900" } },
    update: {},
    create: {
      storeId,
      code: "3900",
      name: "Inter-Branch Stock Clearing",
      accountType: "EQUITY",
      normalBalance: "CREDIT",
      isSystem: true,
      isActive: true,
    },
  });
}

async function ensureDestinationProductForTransfer(
  tx: DbTransactionClient,
  destStoreId: string,
  sourceProductId: string,
) {
  const srcProd = await tx.product.findUniqueOrThrow({
    where: { id: sourceProductId },
    include: {
      category: { select: { name: true, slug: true } },
      baseUnit: { select: { code: true } },
      defaultPurchaseUnit: { select: { code: true } },
      defaultSaleUnit: { select: { code: true } },
    },
  });

  const existingDest = await tx.product.findFirst({
    where: { storeId: destStoreId, sku: srcProd.sku },
    select: { id: true, name: true, sku: true },
  });
  if (existingDest) {
    return existingDest;
  }

  // Ensure matching Category in destination store
  let destCat = await tx.category.findFirst({
    where: { storeId: destStoreId, name: srcProd.category.name },
    select: { id: true },
  });
  if (!destCat) {
    destCat = await tx.category.create({
      data: {
        storeId: destStoreId,
        name: srcProd.category.name,
        slug: srcProd.category.slug,
        isActive: true,
      },
      select: { id: true },
    });
  }

  const destUnits = await tx.unitOfMeasure.findMany({
    where: { storeId: destStoreId },
    select: { id: true, code: true },
  });
  const unitByCode = new Map(destUnits.map((u) => [u.code, u.id]));
  const baseUnitId = unitByCode.get(srcProd.baseUnit.code) ?? destUnits[0]?.id;
  if (!baseUnitId) {
    throw validationError("Destination store is missing Units of Measure");
  }

  const destProd = await tx.product.create({
    data: {
      storeId: destStoreId,
      categoryId: destCat.id,
      name: srcProd.name,
      brand: srcProd.brand,
      searchAliases: srcProd.searchAliases,
      sku: srcProd.sku,
      barcode: null, // avoid accidental barcode conflict if destination assigns separately
      hsnCode: srcProd.hsnCode,
      baseUnitId,
      defaultPurchaseUnitId: unitByCode.get(srcProd.defaultPurchaseUnit.code) ?? baseUnitId,
      defaultSaleUnitId: unitByCode.get(srcProd.defaultSaleUnit.code) ?? baseUnitId,
      purchasePrice: srcProd.purchasePrice,
      mrp: srcProd.mrp,
      sellingPrice: srcProd.sellingPrice,
      taxMode: srcProd.taxMode,
      gstRate: srcProd.gstRate,
      minStockLevel: srcProd.minStockLevel,
      trackBatches: false,
      trackExpiry: false,
      isActive: true,
      productUnits: {
        create: [
          {
            storeId: destStoreId,
            unitId: baseUnitId,
            factorToBase: 1,
            isBase: true,
            isDefaultPurchase: true,
            isDefaultSale: true,
          },
        ],
      },
    },
    select: { id: true, name: true, sku: true },
  });

  return destProd;
}

export async function executeInterStoreTransfer(params: {
  currentStoreId: string;
  tenantId?: string;
  actorUserId: string;
  idempotencyKey: string;
  input: z.infer<typeof interStoreTransferSchema>;
}) {
  const { currentStoreId, tenantId, actorUserId, idempotencyKey, input } = params;

  const current = await prisma.store.findUniqueOrThrow({
    where: { id: currentStoreId },
    select: { businessId: true },
  });
  if (tenantId && current.businessId !== tenantId) {
    throw notFoundError("Active store not found in your business");
  }

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId: currentStoreId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/stores/transfers",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const [sourceStore, destStore] = await Promise.all([
          tx.store.findFirst({
            where: { id: input.sourceStoreId, businessId: current.businessId, isActive: true },
          }),
          tx.store.findFirst({
            where: { id: input.destinationStoreId, businessId: current.businessId, isActive: true },
          }),
        ]);

        if (!sourceStore || !destStore) {
          throw notFoundError("Source and destination stores must belong to your active business");
        }

        await ensureInterBranchClearingAccount(tx, sourceStore.id);
        await ensureInterBranchClearingAccount(tx, destStore.id);

        const transferId = randomUUID();
        const transferNumber = await nextDocumentNumber(tx, sourceStore.id, "TRANSFER");
        let totalCostValue = toDecimal(0);

        const itemRecords: Array<{
          sourceProductId: string;
          destinationProductId: string;
          skuSnapshot: string;
          productNameSnapshot: string;
          baseQty: ReturnType<typeof roundQty>;
          wacUnitCost: ReturnType<typeof roundCost>;
          lineCostTotal: ReturnType<typeof roundMoney>;
        }> = [];

        for (const line of input.items) {
          const srcProd = await tx.product.findFirst({
            where: { id: line.sourceProductId, storeId: sourceStore.id, isActive: true },
            select: { id: true, name: true, sku: true, baseUnitId: true },
          });
          if (!srcProd) {
            throw notFoundError("One or more source store products were not found");
          }

          const qtyBase = roundQty(line.qtyBase);
          const deduction = await deductStock(tx, {
            storeId: sourceStore.id,
            productId: srcProd.id,
            movementType: "TRANSFER_OUT",
            qtyBase,
            displayUnitId: srcProd.baseUnitId,
            displayQty: qtyBase,
            conversionFactor: 1,
            referenceType: "TRANSFER",
            referenceId: transferId,
            reason: `Transfer ${transferNumber} -> ${destStore.name}`,
            actorUserId,
          });

          const lineCostTotal = roundMoney(deduction.totalCostDelta.abs());
          const wacUnitCost = qtyBase.greaterThan(0)
            ? roundCost(lineCostTotal.div(qtyBase))
            : roundCost(0);

          if (lineCostTotal.isZero()) {
            throw businessRuleError(
              "VALIDATION_ERROR",
              `Cannot compute asset cost for zero-valued stock "${srcProd.name}"`,
            );
          }

          const destProd = await ensureDestinationProductForTransfer(
            tx,
            destStore.id,
            srcProd.id,
          );

          await increaseStock(tx, {
            storeId: destStore.id,
            productId: destProd.id,
            movementType: "TRANSFER_IN",
            qtyBase,
            unitCostBase: wacUnitCost,
            totalCostOverride: lineCostTotal,
            referenceType: "TRANSFER",
            referenceId: transferId,
            reason: `Transfer ${transferNumber} <- ${sourceStore.name}`,
            actorUserId,
          });

          totalCostValue = totalCostValue.plus(lineCostTotal);
          itemRecords.push({
            sourceProductId: srcProd.id,
            destinationProductId: destProd.id,
            skuSnapshot: srcProd.sku,
            productNameSnapshot: srcProd.name,
            baseQty: qtyBase,
            wacUnitCost,
            lineCostTotal,
          });
        }

        const totalRounded = roundMoney(totalCostValue);

        await postJournalEntry(tx, {
          storeId: sourceStore.id,
          actorUserId,
          sourceType: "INTER_STORE_TRANSFER",
          sourceId: transferId,
          description: `Stock transfer out ${transferNumber} to ${destStore.name}`,
          lines: [
            { accountCode: "3900", debitAmount: totalRounded },
            { accountCode: "1300", creditAmount: totalRounded },
          ],
        });

        await postJournalEntry(tx, {
          storeId: destStore.id,
          actorUserId,
          sourceType: "INTER_STORE_TRANSFER",
          sourceId: transferId,
          description: `Stock transfer in ${transferNumber} from ${sourceStore.name}`,
          lines: [
            { accountCode: "1300", debitAmount: totalRounded },
            { accountCode: "3900", creditAmount: totalRounded },
          ],
        });

        const transfer = await tx.storeTransfer.create({
          data: {
            id: transferId,
            businessId: current.businessId,
            transferNumber,
            sourceStoreId: sourceStore.id,
            destinationStoreId: destStore.id,
            status: "COMPLETED",
            notes: input.notes ?? null,
            totalCostValue: totalRounded,
            createdByUserId: actorUserId,
            items: {
              create: itemRecords,
            },
          },
          include: {
            sourceStore: { select: { id: true, name: true, code: true } },
            destinationStore: { select: { id: true, name: true, code: true } },
            createdBy: { select: { fullName: true } },
            items: true,
          },
        });

        return {
          id: transfer.id,
          transferNumber: transfer.transferNumber,
          sourceStore: transfer.sourceStore,
          destinationStore: transfer.destinationStore,
          status: transfer.status,
          totalCostValue: formatFixedMoney(transfer.totalCostValue),
          notes: transfer.notes,
          createdByName: transfer.createdBy.fullName,
          createdAt: transfer.createdAt.toISOString(),
          items: transfer.items.map((it) => ({
            id: it.id,
            sku: it.skuSnapshot,
            productName: it.productNameSnapshot,
            baseQty: formatFixedQty(it.baseQty),
            lineCostTotal: formatFixedMoney(it.lineCostTotal),
          })),
        };
      },
    });
  });
}

export async function listStoreTransfers(currentStoreId: string, expectedTenantId?: string) {
  const current = await prisma.store.findUniqueOrThrow({
    where: { id: currentStoreId },
    select: { businessId: true },
  });
  if (expectedTenantId && current.businessId !== expectedTenantId) {
    throw notFoundError("Active store not found in your business");
  }

  const rows = await prisma.storeTransfer.findMany({
    where: { businessId: current.businessId },
    orderBy: [{ createdAt: "desc" }],
    take: 50,
    include: {
      sourceStore: { select: { id: true, name: true, code: true } },
      destinationStore: { select: { id: true, name: true, code: true } },
      createdBy: { select: { fullName: true } },
      items: true,
    },
  });

  return rows.map((tr) => ({
    id: tr.id,
    transferNumber: tr.transferNumber,
    sourceStore: tr.sourceStore,
    destinationStore: tr.destinationStore,
    status: tr.status,
    totalCostValue: formatFixedMoney(tr.totalCostValue),
    notes: tr.notes,
    createdByName: tr.createdBy.fullName,
    createdAt: tr.createdAt.toISOString(),
    items: tr.items.map((it) => ({
      id: it.id,
      sku: it.skuSnapshot,
      productName: it.productNameSnapshot,
      baseQty: formatFixedQty(it.baseQty),
      lineCostTotal: formatFixedMoney(it.lineCostTotal),
    })),
  }));
}
