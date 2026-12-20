import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import {
  computeAndCacheSimilarProductsForStore,
  getSimilarProductsForStorefront,
} from "@/modules/recommendations/content-based.recommender";
import { withTenantTx, withUnscopedAppRoleTx } from "@/shared/db/tenant-tx";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;

async function cleanDb() {
  await prisma.customerRecommendationProfile.deleteMany({});
  await prisma.customerProductInteraction.deleteMany({});
  await prisma.recommendationImpression.deleteMany({});
  await prisma.productEvent.deleteMany({});
  await prisma.productRecommendation.deleteMany({});
  await prisma.productCoPurchase.deleteMany({});
  await prisma.productPopularity.deleteMany({});
  await prisma.productRelation.deleteMany({});
  await prisma.merchantRecommendationRule.deleteMany({});
  await prisma.recommendationConfig.deleteMany({});
  await prisma.inventoryReservation.deleteMany({});
  await prisma.onlineOrderPayment.deleteMany({});
  await prisma.onlineOrderEvent.deleteMany({});
  await prisma.onlineOrderItem.deleteMany({});
  await prisma.onlineOrder.deleteMany({});
  await prisma.onlineCartItem.deleteMany({});
  await prisma.onlineCart.deleteMany({});
  await prisma.customerStoreLink.deleteMany({});
  await prisma.customerAddress.deleteMany({});
  await prisma.customerSession.deleteMany({});
  await prisma.otpChallenge.deleteMany({});
  await prisma.customerAccount.deleteMany({});
  await prisma.featureEntitlement.deleteMany({});
  await prisma.subscription.deleteMany({});
  await prisma.tenantSettings.deleteMany({});
  await prisma.storeMembership.deleteMany({});
  await prisma.userMembership.deleteMany({});
  await prisma.whatsAppOutbox.deleteMany({});
  await prisma.voiceCommandLog.deleteMany({});
  await prisma.storeTransferItem.deleteMany({});
  await prisma.storeTransfer.deleteMany({});
  await prisma.sale.updateMany({ data: { exchangeForReturnId: null } });
  await prisma.salesReturnItem.deleteMany({});
  await prisma.salesReturn.deleteMany({});
  await prisma.customerPayment.deleteMany({});
  await prisma.customerLedgerEntry.deleteMany({});
  await prisma.salePayment.deleteMany({});
  await prisma.saleItem.deleteMany({});
  await prisma.sale.deleteMany({});
  await prisma.customer.deleteMany({});
  await prisma.expense.deleteMany({});
  await prisma.ownerTransaction.deleteMany({});
  await prisma.cashbookEntry.deleteMany({});
  await prisma.cashRegisterSession.deleteMany({});
  await prisma.purchaseReturnItem.deleteMany({});
  await prisma.purchaseReturn.deleteMany({});
  await prisma.supplierPayment.deleteMany({});
  await prisma.supplierLedgerEntry.deleteMany({});
  await prisma.stockCountItem.deleteMany({});
  await prisma.stockCountSession.deleteMany({});
  await prisma.stockMovement.deleteMany({});
  await prisma.inventoryBatch.deleteMany({});
  await prisma.inventoryBalance.deleteMany({});
  await prisma.purchaseItem.deleteMany({});
  await prisma.purchase.deleteMany({});
  await prisma.purchaseOrderItem.deleteMany({});
  await prisma.purchaseOrder.deleteMany({});
  await prisma.supplier.deleteMany({});
  await prisma.journalLine.deleteMany({});
  await prisma.journalEntry.deleteMany({});
  await prisma.productUnit.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.idempotencyRecord.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.loginHistory.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.sequenceCounter.deleteMany({});
  await prisma.expenseCategory.deleteMany({});
  await prisma.unitOfMeasure.deleteMany({});
  await prisma.account.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.store.deleteMany({});
  await prisma.business.deleteMany({});
}

async function seedTenantCatalog(slug: string, code: string) {
  const biz = await prisma.business.create({
    data: { name: `Biz ${code}`, slug: `biz-${slug}`, planCode: "CORE_ONLINE", status: "ACTIVE" },
  });
  await prisma.subscription.create({
    data: { tenantId: biz.id, planCode: "CORE_ONLINE", status: "ACTIVE" },
  });
  await prisma.featureEntitlement.create({
    data: { tenantId: biz.id, featureKey: "online_store", enabled: true },
  });
  const store = await prisma.store.create({
    data: {
      businessId: biz.id,
      name: `Store ${code}`,
      code,
      slug,
      isActive: true,
      storefrontEnabled: true,
      onlineOrderingEnabled: true,
    },
  });
  const pcs = await prisma.unitOfMeasure.create({
    data: {
      tenantId: biz.id,
      storeId: store.id,
      code: "pcs",
      name: "Piece",
      symbol: "pcs",
      isDiscrete: true,
      measurementType: "COUNT",
    },
  });
  const catStaples = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Staples", slug: "staples" },
  });
  const catSalt = await prisma.category.create({
    data: {
      tenantId: biz.id,
      storeId: store.id,
      name: "Salt",
      slug: "salt",
      parentId: catStaples.id,
    },
  });
  const catSnacks = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Snacks", slug: "snacks" },
  });

  const makeSku = async (data: {
    name: string;
    sku: string;
    brand?: string;
    aliases?: string;
    catId: string;
    price: string;
    qty: string;
    onlineVisible?: boolean;
  }) => {
    const p = await prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId: data.catId,
        name: data.name,
        brand: data.brand ?? null,
        searchAliases: data.aliases ?? null,
        sku: data.sku,
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        defaultSaleUnitId: pcs.id,
        purchasePrice: "10.00",
        mrp: "40.00",
        sellingPrice: data.price,
        onlineVisible: data.onlineVisible ?? true,
        isActive: true,
      },
    });
    await prisma.productUnit.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        productId: p.id,
        unitId: pcs.id,
        factorToBase: "1.000000",
        isBase: true,
        isDefaultPurchase: true,
        isDefaultSale: true,
      },
    });
    await prisma.inventoryBalance.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        productId: p.id,
        onHandQty: data.qty,
        reservedQty: "0.000",
        weightedAvgCost: "10.000000",
        inventoryAssetValue: "100.00",
      },
    });
    return p;
  };

  const tataSalt1kg = await makeSku({
    name: "Tata Salt Iodized 1kg",
    sku: "TATA-SALT-1KG",
    brand: "Tata",
    aliases: "namak, mith",
    catId: catSalt.id,
    price: "28.00",
    qty: "25.000",
  });
  const aashirvaadSalt1kg = await makeSku({
    name: "Aashirvaad Iodized Salt 1kg",
    sku: "AASH-SALT-1KG",
    brand: "Aashirvaad",
    aliases: "namak",
    catId: catSalt.id,
    price: "26.00",
    qty: "20.000",
  });
  const tataSalt500g = await makeSku({
    name: "Tata Salt Iodized 500g",
    sku: "TATA-SALT-500G",
    brand: "Tata",
    aliases: "namak",
    catId: catSalt.id,
    price: "15.00",
    qty: "15.000",
  });
  const oosSalt = await makeSku({
    name: "Rock Salt 1kg",
    sku: "ROCK-SALT-OOS",
    brand: "Tata",
    aliases: "sendha namak",
    catId: catSalt.id,
    price: "35.00",
    qty: "0.000",
  });
  const hiddenSalt = await makeSku({
    name: "Hidden Salt 1kg",
    sku: "HIDE-SALT",
    brand: "Tata",
    aliases: "namak",
    catId: catSalt.id,
    price: "25.00",
    qty: "50.000",
    onlineVisible: false,
  });
  const chips = await makeSku({
    name: "Lays Salted Chips 50g",
    sku: "LAYS-50G",
    brand: "Lays",
    catId: catSnacks.id,
    price: "20.00",
    qty: "40.000",
  });

  return { biz, store, tataSalt1kg, aashirvaadSalt1kg, tataSalt500g, oosSalt, hiddenSalt, chips };
}

describe("Recommendation Engine Phase 1 — Similarity Cache & RLS Isolation (Integration)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await prisma.$disconnect();
  });

  it("enforces fail-closed RLS, self-pair CHECK, and clientEventId deduplication across recommendation tables", async () => {
    const a = await seedTenantCatalog("rec-rls-a", "REC-RLS-A");
    const b = await seedTenantCatalog("rec-rls-b", "REC-RLS-B");

    await computeAndCacheSimilarProductsForStore({
      tenantId: a.biz.id,
      storeId: a.store.id,
    });
    await computeAndCacheSimilarProductsForStore({
      tenantId: b.biz.id,
      storeId: b.store.id,
    });

    // Unscoped kirana_app returns 0 rows
    const unscopedCount = await withUnscopedAppRoleTx((tx) => tx.productRecommendation.count());
    expect(unscopedCount).toBe(0);

    // Tenant A sees strictly Tenant A's cached recommendations
    const aRows = await withTenantTx({ tenantId: a.biz.id, storeId: a.store.id }, (tx) =>
      tx.productRecommendation.findMany(),
    );
    expect(aRows.length).toBeGreaterThan(0);
    expect(aRows.every((r) => r.tenantId === a.biz.id && r.storeId === a.store.id)).toBe(true);

    // Self-referential ProductRelation rejected by DB CHECK constraint
    await expect(
      prisma.productRelation.create({
        data: {
          tenantId: a.biz.id,
          storeId: a.store.id,
          sourceProductId: a.tataSalt1kg.id,
          targetProductId: a.tataSalt1kg.id,
          relationType: "SIMILAR",
        },
      }),
    ).rejects.toThrow();

    // Partial unique index deduplicates repeated clientEventId per store
    await prisma.productEvent.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        eventType: "PRODUCT_VIEWED",
        clientEventId: "evt-dup-1",
        productId: a.tataSalt1kg.id,
      },
    });
    await expect(
      prisma.productEvent.create({
        data: {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "PRODUCT_VIEWED",
          clientEventId: "evt-dup-1",
          productId: a.tataSalt1kg.id,
        },
      }),
    ).rejects.toThrow();
  });

  it("caches and serves tenant-isolated SIMILAR_PRODUCTS excluding out-of-stock, hidden, and cross-tenant SKUs", async () => {
    const a = await seedTenantCatalog("shop-salt-a", "SALT-A");
    const b = await seedTenantCatalog("shop-salt-b", "SALT-B");

    // Precompute cache for Shop A only; verify cold-start live fallback works on Shop B too
    const statsA = await computeAndCacheSimilarProductsForStore({
      tenantId: a.biz.id,
      storeId: a.store.id,
    });
    expect(statsA.productsEvaluated).toBe(5); // excludes hidden salt
    expect(statsA.recommendationsCached).toBeGreaterThan(0);

    const recA = await getSimilarProductsForStorefront({
      slug: a.store.slug,
      productId: a.tataSalt1kg.id,
      limit: 6,
    });
    const idsA = recA.items.map((i) => i.product.id);
    expect(idsA).toEqual(expect.arrayContaining([a.aashirvaadSalt1kg.id, a.tataSalt500g.id]));
    expect(idsA).not.toContain(a.tataSalt1kg.id);
    expect(idsA).not.toContain(a.oosSalt.id);
    expect(idsA).not.toContain(a.hiddenSalt.id);
    expect(idsA).not.toContain(a.chips.id);
    expect(idsA).not.toContain(b.aashirvaadSalt1kg.id);
    // Ensure zero cost fields exposed on public recommendation DTO
    expect((recA.items[0]?.product as unknown as Record<string, unknown>)?.purchasePrice).toBeUndefined();

    // Cold-start Shop B (no precomputed cache rows) still serves Shop B salt alternatives strictly isolated
    const recB = await getSimilarProductsForStorefront({
      slug: b.store.slug,
      productId: b.tataSalt1kg.id,
      limit: 6,
    });
    const idsB = recB.items.map((i) => i.product.id);
    expect(idsB).toEqual(expect.arrayContaining([b.aashirvaadSalt1kg.id, b.tataSalt500g.id]));
    expect(idsB).not.toContain(a.aashirvaadSalt1kg.id);

    // Out-of-stock transition on cached SKU immediately drops it on read
    await prisma.inventoryBalance.update({
      where: { productId: a.aashirvaadSalt1kg.id },
      data: { onHandQty: "0.000" },
    });
    const recAAfterOos = await getSimilarProductsForStorefront({
      slug: a.store.slug,
      productId: a.tataSalt1kg.id,
      limit: 6,
    });
    expect(recAAfterOos.items.map((i) => i.product.id)).not.toContain(a.aashirvaadSalt1kg.id);
  });
});
