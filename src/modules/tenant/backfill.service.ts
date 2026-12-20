import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { verifyIntegrity } from "@/modules/accounting/reconciliation.service";

export const STORE_SCOPED_TENANT_TABLES = [
  "IdempotencyRecord",
  "User",
  "Session",
  "LoginHistory",
  "Account",
  "ExpenseCategory",
  "UnitOfMeasure",
  "Category",
  "Product",
  "ProductUnit",
  "InventoryBalance",
  "InventoryBatch",
  "StockMovement",
  "StockCountSession",
  "JournalEntry",
  "SequenceCounter",
  "AuditLog",
  "Supplier",
  "SupplierLedgerEntry",
  "PurchaseOrder",
  "Purchase",
  "PurchaseReturn",
  "SupplierPayment",
  "CashRegisterSession",
  "CashbookEntry",
  "Customer",
  "CustomerLedgerEntry",
  "CustomerPayment",
  "Sale",
  "SalesReturn",
  "Expense",
  "OwnerTransaction",
  "WhatsAppOutbox",
  "VoiceCommandLog",
] as const;

export const CHILD_STORE_TENANT_TABLES = [
  { table: "StockCountItem", fkColumn: "sessionId", parentTable: "StockCountSession" },
  { table: "JournalLine", fkColumn: "journalEntryId", parentTable: "JournalEntry" },
  { table: "PurchaseOrderItem", fkColumn: "purchaseOrderId", parentTable: "PurchaseOrder" },
  { table: "PurchaseItem", fkColumn: "purchaseId", parentTable: "Purchase" },
  { table: "PurchaseReturnItem", fkColumn: "purchaseReturnId", parentTable: "PurchaseReturn" },
  { table: "SaleItem", fkColumn: "saleId", parentTable: "Sale" },
  { table: "SalePayment", fkColumn: "saleId", parentTable: "Sale" },
  { table: "SalesReturnItem", fkColumn: "salesReturnId", parentTable: "SalesReturn" },
] as const;

export function buildUrlSlug(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : fallback;
}

async function allocateUniqueBusinessSlug(
  tx: DbTransactionClient,
  name: string,
  businessId: string,
): Promise<string> {
  const base = buildUrlSlug(name, `shop-${businessId.slice(0, 8)}`);
  let candidate = base;
  let suffix = 1;
  while (true) {
    const taken = await tx.business.findFirst({
      where: { slug: candidate, id: { not: businessId } },
      select: { id: true },
    });
    if (!taken) return candidate;
    suffix += 1;
    candidate = `${base.slice(0, 56)}-${suffix}`;
  }
}

async function allocateUniqueStoreSlug(
  tx: DbTransactionClient,
  name: string,
  code: string,
  storeId: string,
): Promise<string> {
  const base = buildUrlSlug(name || code, `store-${storeId.slice(0, 8)}`);
  let candidate = base;
  let suffix = 1;
  while (true) {
    const taken = await tx.store.findFirst({
      where: { slug: candidate, id: { not: storeId } },
      select: { id: true },
    });
    if (!taken) return candidate;
    suffix += 1;
    candidate = `${base.slice(0, 56)}-${suffix}`;
  }
}

export interface BackfillSummary {
  businessesProcessed: number;
  storesProcessed: number;
  membershipsEnsured: number;
  storeMembershipsEnsured: number;
  updatedTableRows: Record<string, number>;
}

/**
 * Idempotently converts existing single-installation Business/Store/User/Operational
 * records into Tenant #1+ records while preserving every historical UUID, invoice,
 * stock movement, customer balance, and GL journal entry.
 */
export async function backfillMultiTenantFoundation(): Promise<BackfillSummary> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(77099)`;

    const businesses = await tx.business.findMany({
      orderBy: [{ createdAt: "asc" }],
      include: {
        stores: {
          orderBy: [{ createdAt: "asc" }],
        },
      },
    });

    let storesProcessed = 0;
    let membershipsEnsured = 0;
    let storeMembershipsEnsured = 0;

    for (const biz of businesses) {
      const slug = biz.slug ?? (await allocateUniqueBusinessSlug(tx, biz.name, biz.id));
      const ownerCandidate = await tx.user.findFirst({
        where: {
          store: { businessId: biz.id },
          role: "OWNER",
          isActive: true,
        },
        orderBy: [{ createdAt: "asc" }],
        select: { email: true, phone: true },
      });

      await tx.business.update({
        where: { id: biz.id },
        data: {
          slug,
          ownerEmail: biz.ownerEmail ?? ownerCandidate?.email ?? null,
          ownerPhone: biz.ownerPhone ?? ownerCandidate?.phone ?? null,
        },
      });

      await tx.tenantSettings.upsert({
        where: { tenantId: biz.id },
        update: {},
        create: {
          tenantId: biz.id,
          reservationTtlMinutes: 30,
          allowStorefrontCustomDomain: false,
        },
      });

      const activeSub = await tx.subscription.findFirst({
        where: { tenantId: biz.id },
        select: { id: true },
      });
      if (!activeSub) {
        await tx.subscription.create({
          data: {
            tenantId: biz.id,
            planCode: biz.planCode,
            status: "ACTIVE",
          },
        });
      }

      const maxStores = Math.max(1, biz.stores.length);
      await tx.featureEntitlement.upsert({
        where: {
          tenantId_featureKey: {
            tenantId: biz.id,
            featureKey: "online_store",
          },
        },
        update: {},
        create: {
          tenantId: biz.id,
          featureKey: "online_store",
          enabled: biz.planCode === "CORE_ONLINE",
        },
      });
      await tx.featureEntitlement.upsert({
        where: {
          tenantId_featureKey: {
            tenantId: biz.id,
            featureKey: "max_stores",
          },
        },
        update: {},
        create: {
          tenantId: biz.id,
          featureKey: "max_stores",
          enabled: true,
          limitValue: maxStores,
        },
      });

      for (const store of biz.stores) {
        storesProcessed += 1;
        if (!store.slug) {
          const storeSlug = await allocateUniqueStoreSlug(tx, store.name, store.code, store.id);
          await tx.store.update({
            where: { id: store.id },
            data: { slug: storeSlug },
          });
        }
      }
    }

    const updatedTableRows: Record<string, number> = {};

    for (const table of STORE_SCOPED_TENANT_TABLES) {
      const updated = await tx.$executeRawUnsafe(
        `UPDATE "${table}" AS t
         SET "tenantId" = s."businessId"
         FROM "Store" AS s
         WHERE t."storeId" = s."id"
           AND (t."tenantId" IS NULL OR t."tenantId" <> s."businessId")`,
      );
      updatedTableRows[table] = Number(updated);
    }

    for (const child of CHILD_STORE_TENANT_TABLES) {
      const updated = await tx.$executeRawUnsafe(
        `UPDATE "${child.table}" AS c
         SET "tenantId" = p."tenantId",
             "storeId" = p."storeId"
         FROM "${child.parentTable}" AS p
         WHERE c."${child.fkColumn}" = p."id"
           AND (
             c."tenantId" IS DISTINCT FROM p."tenantId"
             OR c."storeId" IS DISTINCT FROM p."storeId"
           )`,
      );
      updatedTableRows[child.table] = Number(updated);
    }

    const updatedTransferItems = await tx.$executeRawUnsafe(
      `UPDATE "StoreTransferItem" AS c
       SET "tenantId" = p."businessId"
       FROM "StoreTransfer" AS p
       WHERE c."transferId" = p."id"
         AND c."tenantId" IS DISTINCT FROM p."businessId"`,
    );
    updatedTableRows["StoreTransferItem"] = Number(updatedTransferItems);

    const users = await tx.user.findMany({
      include: {
        store: {
          select: { id: true, businessId: true },
        },
      },
      orderBy: [{ createdAt: "asc" }],
    });

    for (const user of users) {
      const tenantId = user.store.businessId;
      const membership = await tx.userMembership.upsert({
        where: {
          tenantId_userId: {
            tenantId,
            userId: user.id,
          },
        },
        update: {
          role: user.role,
          isActive: user.isActive,
        },
        create: {
          tenantId,
          userId: user.id,
          role: user.role,
          isActive: user.isActive,
          isDefault: true,
        },
      });
      membershipsEnsured += 1;

      if (user.role === "OWNER") {
        const tenantStores = await tx.store.findMany({
          where: { businessId: tenantId },
          select: { id: true, isActive: true },
        });
        for (const branch of tenantStores) {
          await tx.storeMembership.upsert({
            where: {
              membershipId_storeId: {
                membershipId: membership.id,
                storeId: branch.id,
              },
            },
            update: {
              isActive: user.isActive && branch.isActive,
            },
            create: {
              tenantId,
              membershipId: membership.id,
              storeId: branch.id,
              isActive: user.isActive && branch.isActive,
            },
          });
          storeMembershipsEnsured += 1;
        }
      } else {
        await tx.storeMembership.upsert({
          where: {
            membershipId_storeId: {
              membershipId: membership.id,
              storeId: user.storeId,
            },
          },
          update: {
            isActive: user.isActive,
          },
          create: {
            tenantId,
            membershipId: membership.id,
            storeId: user.storeId,
            isActive: user.isActive,
          },
        });
        storeMembershipsEnsured += 1;
      }
    }

    return {
      businessesProcessed: businesses.length,
      storesProcessed,
      membershipsEnsured,
      storeMembershipsEnsured,
      updatedTableRows,
    };
  });
}

export interface BackfillValidationReport {
  ok: boolean;
  missingBusinessSlugs: number;
  missingStoreSlugs: number;
  missingTenantSettings: number;
  missingSubscriptions: number;
  missingUserMemberships: number;
  nullTenantRows: Record<string, number>;
  mismatchedTenantRows: Record<string, number>;
  storeReconciliations: Array<{
    storeId: string;
    storeName: string;
    passedCount: number;
    totalChecks: number;
    ok: boolean;
  }>;
}

/**
 * Validates zero null/mismatched `tenantId` rows across all tables, confirms
 * memberships/settings coverage, and verifies 7/7 accounting & inventory invariants
 * on every store before tightening NOT NULL / RLS constraints.
 */
export async function validateTenantBackfillIntegrity(): Promise<BackfillValidationReport> {
  const [missingBizSlugRows, missingStoreSlugRows, businesses, users, stores] = await Promise.all([
    prisma.$queryRaw<Array<{ cnt: bigint }>>`SELECT COUNT(*) AS cnt FROM "Business" WHERE "slug" IS NULL OR "slug" = ''`,
    prisma.$queryRaw<Array<{ cnt: bigint }>>`SELECT COUNT(*) AS cnt FROM "Store" WHERE "slug" IS NULL OR "slug" = ''`,
    prisma.business.findMany({
      select: {
        id: true,
        settings: { select: { tenantId: true } },
        subscriptions: { select: { id: true } },
      },
    }),
    prisma.user.findMany({
      select: {
        id: true,
        store: { select: { businessId: true } },
        userMemberships: { select: { tenantId: true, storeMemberships: { select: { storeId: true } } } },
      },
    }),
    prisma.store.findMany({
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }],
    }),
  ]);

  const missingBusinessSlugs = Number(missingBizSlugRows[0]?.cnt ?? 0);
  const missingStoreSlugs = Number(missingStoreSlugRows[0]?.cnt ?? 0);

  const missingTenantSettings = businesses.filter((b) => !b.settings).length;
  const missingSubscriptions = businesses.filter((b) => b.subscriptions.length === 0).length;
  const missingUserMemberships = users.filter(
    (u) => !u.userMemberships.some((m) => m.tenantId === u.store.businessId && m.storeMemberships.length > 0),
  ).length;

  const nullTenantRows: Record<string, number> = {};
  const mismatchedTenantRows: Record<string, number> = {};

  for (const table of STORE_SCOPED_TENANT_TABLES) {
    const nullRows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      table === "LoginHistory"
        ? `SELECT COUNT(*) AS cnt FROM "LoginHistory" WHERE "storeId" IS NOT NULL AND "tenantId" IS NULL`
        : `SELECT COUNT(*) AS cnt FROM "${table}" WHERE "tenantId" IS NULL`,
    );
    const nullCount = Number(nullRows[0]?.cnt ?? 0);
    if (nullCount > 0) nullTenantRows[table] = nullCount;

    const mismatchRows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `SELECT COUNT(*) AS cnt
       FROM "${table}" AS t
       JOIN "Store" AS s ON s."id" = t."storeId"
       WHERE t."tenantId" IS DISTINCT FROM s."businessId"`,
    );
    const mismatchCount = Number(mismatchRows[0]?.cnt ?? 0);
    if (mismatchCount > 0) mismatchedTenantRows[table] = mismatchCount;
  }

  for (const child of CHILD_STORE_TENANT_TABLES) {
    const nullRows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `SELECT COUNT(*) AS cnt FROM "${child.table}" WHERE "tenantId" IS NULL OR "storeId" IS NULL`,
    );
    const nullCount = Number(nullRows[0]?.cnt ?? 0);
    if (nullCount > 0) nullTenantRows[child.table] = nullCount;

    const mismatchRows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `SELECT COUNT(*) AS cnt
       FROM "${child.table}" AS c
       JOIN "${child.parentTable}" AS p ON p."id" = c."${child.fkColumn}"
       WHERE c."tenantId" IS DISTINCT FROM p."tenantId"
          OR c."storeId" IS DISTINCT FROM p."storeId"`,
    );
    const mismatchCount = Number(mismatchRows[0]?.cnt ?? 0);
    if (mismatchCount > 0) mismatchedTenantRows[child.table] = mismatchCount;
  }

  const transferNullRows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
    `SELECT COUNT(*) AS cnt FROM "StoreTransferItem" WHERE "tenantId" IS NULL`,
  );
  const transferNullCount = Number(transferNullRows[0]?.cnt ?? 0);
  if (transferNullCount > 0) nullTenantRows["StoreTransferItem"] = transferNullCount;

  const storeReconciliations: BackfillValidationReport["storeReconciliations"] = [];
  for (const store of stores) {
    const recon = await verifyIntegrity(store.id);
    storeReconciliations.push({
      storeId: store.id,
      storeName: store.name,
      passedCount: recon.passedCount,
      totalChecks: recon.totalChecks,
      ok: recon.ok,
    });
  }

  const ok =
    missingBusinessSlugs === 0 &&
    missingStoreSlugs === 0 &&
    missingTenantSettings === 0 &&
    missingSubscriptions === 0 &&
    missingUserMemberships === 0 &&
    Object.keys(nullTenantRows).length === 0 &&
    Object.keys(mismatchedTenantRows).length === 0 &&
    storeReconciliations.every((r) => r.ok);

  return {
    ok,
    missingBusinessSlugs,
    missingStoreSlugs,
    missingTenantSettings,
    missingSubscriptions,
    missingUserMemberships,
    nullTenantRows,
    mismatchedTenantRows,
    storeReconciliations,
  };
}
