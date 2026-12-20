import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const STORE_SCOPED_TENANT_TABLES = [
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
];

const CHILD_STORE_TENANT_TABLES = [
  { table: "StockCountItem", fkColumn: "sessionId", parentTable: "StockCountSession" },
  { table: "JournalLine", fkColumn: "journalEntryId", parentTable: "JournalEntry" },
  { table: "PurchaseOrderItem", fkColumn: "purchaseOrderId", parentTable: "PurchaseOrder" },
  { table: "PurchaseItem", fkColumn: "purchaseId", parentTable: "Purchase" },
  { table: "PurchaseReturnItem", fkColumn: "purchaseReturnId", parentTable: "PurchaseReturn" },
  { table: "SaleItem", fkColumn: "saleId", parentTable: "Sale" },
  { table: "SalePayment", fkColumn: "saleId", parentTable: "Sale" },
  { table: "SalesReturnItem", fkColumn: "salesReturnId", parentTable: "SalesReturn" },
];

function buildUrlSlug(input, fallback) {
  const cleaned = String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : fallback;
}

async function allocateSlug(tx, model, name, id, prefix) {
  const base = buildUrlSlug(name, `${prefix}-${id.slice(0, 8)}`);
  let candidate = base;
  let suffix = 1;
  while (true) {
    const existing = await tx[model].findFirst({
      where: { slug: candidate, id: { not: id } },
      select: { id: true },
    });
    if (!existing) return candidate;
    suffix += 1;
    candidate = `${base.slice(0, 56)}-${suffix}`;
  }
}

async function main() {
  const dbUrl = process.argv[2] || process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error("DATABASE_URL is required");
  }

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(77099)`;

      const businesses = await tx.business.findMany({
        orderBy: [{ createdAt: "asc" }],
        include: { stores: { orderBy: [{ createdAt: "asc" }] } },
      });

      for (const biz of businesses) {
        const slug = biz.slug ?? (await allocateSlug(tx, "business", biz.name, biz.id, "shop"));
        const owner = await tx.user.findFirst({
          where: { store: { businessId: biz.id }, role: "OWNER", isActive: true },
          orderBy: [{ createdAt: "asc" }],
          select: { email: true, phone: true },
        });
        await tx.business.update({
          where: { id: biz.id },
          data: {
            slug,
            ownerEmail: biz.ownerEmail ?? owner?.email ?? null,
            ownerPhone: biz.ownerPhone ?? owner?.phone ?? null,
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
        const sub = await tx.subscription.findFirst({ where: { tenantId: biz.id } });
        if (!sub) {
          await tx.subscription.create({
            data: { tenantId: biz.id, planCode: biz.planCode, status: "ACTIVE" },
          });
        }
        await tx.featureEntitlement.upsert({
          where: { tenantId_featureKey: { tenantId: biz.id, featureKey: "online_store" } },
          update: {},
          create: {
            tenantId: biz.id,
            featureKey: "online_store",
            enabled: biz.planCode === "CORE_ONLINE",
          },
        });
        await tx.featureEntitlement.upsert({
          where: { tenantId_featureKey: { tenantId: biz.id, featureKey: "max_stores" } },
          update: {},
          create: {
            tenantId: biz.id,
            featureKey: "max_stores",
            enabled: true,
            limitValue: Math.max(1, biz.stores.length),
          },
        });

        for (const store of biz.stores) {
          if (!store.slug) {
            const storeSlug = await allocateSlug(
              tx,
              "store",
              store.name || store.code,
              store.id,
              "store",
            );
            await tx.store.update({ where: { id: store.id }, data: { slug: storeSlug } });
          }
        }
      }

      for (const table of STORE_SCOPED_TENANT_TABLES) {
        await tx.$executeRawUnsafe(
          `UPDATE "${table}" AS t
           SET "tenantId" = s."businessId"
           FROM "Store" AS s
           WHERE t."storeId" = s."id"
             AND (t."tenantId" IS NULL OR t."tenantId" <> s."businessId")`,
        );
      }

      for (const child of CHILD_STORE_TENANT_TABLES) {
        await tx.$executeRawUnsafe(
          `UPDATE "${child.table}" AS c
           SET "tenantId" = p."tenantId",
               "storeId" = p."storeId"
           FROM "${child.parentTable}" AS p
           WHERE c."${child.fkColumn}" = p."id"
             AND (c."tenantId" IS DISTINCT FROM p."tenantId" OR c."storeId" IS DISTINCT FROM p."storeId")`,
        );
      }

      await tx.$executeRawUnsafe(
        `UPDATE "StoreTransferItem" AS c
         SET "tenantId" = p."businessId"
         FROM "StoreTransfer" AS p
         WHERE c."transferId" = p."id"
           AND c."tenantId" IS DISTINCT FROM p."businessId"`,
      );

      const users = await tx.user.findMany({
        include: { store: { select: { id: true, businessId: true } } },
      });

      for (const user of users) {
        const tenantId = user.store.businessId;
        const membership = await tx.userMembership.upsert({
          where: { tenantId_userId: { tenantId, userId: user.id } },
          update: { role: user.role, isActive: user.isActive },
          create: {
            tenantId,
            userId: user.id,
            role: user.role,
            isActive: user.isActive,
            isDefault: true,
          },
        });
        const storesForUser =
          user.role === "OWNER"
            ? await tx.store.findMany({
                where: { businessId: tenantId },
                select: { id: true, isActive: true },
              })
            : [{ id: user.storeId, isActive: true }];

        for (const s of storesForUser) {
          await tx.storeMembership.upsert({
            where: { membershipId_storeId: { membershipId: membership.id, storeId: s.id } },
            update: { isActive: user.isActive && s.isActive },
            create: {
              tenantId,
              membershipId: membership.id,
              storeId: s.id,
              isActive: user.isActive && s.isActive,
            },
          });
        }
      }

      return { businesses: businesses.length, users: users.length };
    });

    console.log("SaaS backfill complete:", JSON.stringify(result));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
