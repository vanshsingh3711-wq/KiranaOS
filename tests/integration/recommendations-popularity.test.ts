import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { recomputeStoreRecommendations } from "@/modules/recommendations/compute-jobs.service";
import {
  computeAndCachePopularityForStore,
  getPopularProductsForStorefront,
  scorePopularityBuckets,
} from "@/modules/recommendations/popularity.recommender";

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

async function seedStore(slug: string, code: string) {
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
  const user = await prisma.user.create({
    data: {
      tenantId: biz.id,
      storeId: store.id,
      fullName: `Owner ${code}`,
      username: `owner_${code.toLowerCase()}`,
      passwordHash: "not-used-in-test",
      role: "OWNER",
      isActive: true,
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
  const catA = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Dairy", slug: "dairy" },
  });
  const catB = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Staples", slug: "staples" },
  });
  const customerAcct = await prisma.customerAccount.create({
    data: { phone: `9198${code.replace(/\D/g, "").padEnd(6, "0").slice(0, 6)}`, fullName: `Shopper ${code}` },
  });

  const makeSku = async (name: string, sku: string, catId: string, price: string, qty = "50.000") => {
    const p = await prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId: catId,
        name,
        sku,
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        defaultSaleUnitId: pcs.id,
        purchasePrice: "10.00",
        mrp: "100.00",
        sellingPrice: price,
        onlineVisible: true,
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
        onHandQty: qty,
        reservedQty: "0.000",
        weightedAvgCost: "10.000000",
        inventoryAssetValue: "500.00",
      },
    });
    return p;
  };

  const milk = await makeSku("Amul Milk 1L", "MILK-1L", catA.id, "66.00");
  const dal = await makeSku("Toor Dal 1kg", "DAL-1KG", catB.id, "148.00");
  const soap = await makeSku("Soap Bar", "SOAP-1", catB.id, "30.00");
  return { biz, store, user, pcs, customerAcct, milk, dal, soap };
}

describe("Recommendation Engine Phase 2 — Popularity & Trending", () => {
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

  it("enforces orders7d >= 2 guard and computes deterministic store/category ranks", () => {
    const scored = scorePopularityBuckets([
      {
        productId: "p-stray-recent",
        categoryId: "c1",
        completedOrderCount: 1,
        uniqueCustomerCount: 1,
        totalUnitsSold: 1,
        recent7dOrders: 1,
        prior21dOrders: 0,
        weightedRevenue: 50,
      },
      {
        productId: "p-trending",
        categoryId: "c1",
        completedOrderCount: 5,
        uniqueCustomerCount: 5,
        totalUnitsSold: 8,
        recent7dOrders: 5,
        prior21dOrders: 0,
        weightedRevenue: 400,
      },
      {
        productId: "p-steady",
        categoryId: "c2",
        completedOrderCount: 12,
        uniqueCustomerCount: 8,
        totalUnitsSold: 15,
        recent7dOrders: 3,
        prior21dOrders: 9,
        weightedRevenue: 900,
      },
    ]);

    const stray = scored.find((s) => s.productId === "p-stray-recent")!;
    const trending = scored.find((s) => s.productId === "p-trending")!;
    const steady = scored.find((s) => s.productId === "p-steady")!;

    expect(stray.trendingScore).toBe(0); // single stray sale NEVER trends
    expect(trending.trendingScore).toBeGreaterThan(0.8);
    expect(steady.storeRank).toBe(1);
    expect(trending.categoryRank).toBe(1);
    expect(stray.categoryRank).toBe(2);
  });

  it("excludes voided/cancelled orders, avoids double-counting linked online orders, isolates tenants, and falls back honestly on cold start", async () => {
    const a = await seedStore("pop-store-a", "POP-11");
    const b = await seedStore("pop-store-b", "POP-22");
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    const makeSale = async (
      s: Awaited<ReturnType<typeof seedStore>>,
      inv: string,
      status: "COMPLETED" | "CANCELLED",
      product: { id: string; name: string },
      qty = "1.000",
      returnedQty = "0.000",
    ) => {
      const sale = await prisma.sale.create({
        data: {
          tenantId: s.biz.id,
          storeId: s.store.id,
          invoiceNumber: inv,
          status,
          saleDate: twoDaysAgo,
          subtotalGross: "100.00",
          taxableAmount: "100.00",
          grandTotal: "100.00",
          paidAmount: "100.00",
          cashierUserId: s.user.id,
        },
      });
      await prisma.saleItem.create({
        data: {
          tenantId: s.biz.id,
          storeId: s.store.id,
          saleId: sale.id,
          productId: product.id,
          unitId: s.pcs.id,
          productNameSnapshot: product.name,
          unitSymbolSnapshot: "pcs",
          unitQty: qty,
          conversionFactor: "1.000000",
          baseQty: qty,
          returnedBaseQty: returnedQty,
          unitPrice: "50.00",
          mrpSnapshot: "60.00",
          taxModeSnapshot: "INCLUSIVE",
          taxableAmount: "50.00",
          taxAmount: "0.00",
          lineTotal: "50.00",
        },
      });
      return sale;
    };

    // Shop A: Milk has 2 completed sales (1 linked to a DELIVERED OnlineOrder -> MUST count as 2, NOT 3!)
    const linkedSale = await makeSale(a, "INV-A1", "COMPLETED", a.milk);
    await makeSale(a, "INV-A2", "COMPLETED", a.milk);
    // Cancelled sale on Soap -> excluded completely!
    await makeSale(a, "INV-A3", "CANCELLED", a.soap);
    // Fully returned sale on Dal -> excluded because netBaseQty === 0
    await makeSale(a, "INV-A4", "COMPLETED", a.dal, "2.000", "2.000");

    // Linked delivered online order (already represented by linkedSale!)
    await prisma.onlineOrder.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        orderNumber: "ONL-A1",
        customerAccountId: a.customerAcct.id,
        saleId: linkedSale.id,
        fulfillmentType: "PICKUP",
        orderStatus: "DELIVERED",
        paymentMethod: "PAY_AT_STORE",
        paymentStatus: "PAID",
        subtotalGross: "50.00",
        grandTotal: "50.00",
        deliveredAt: twoDaysAgo,
        items: {
          create: {
            tenantId: a.biz.id,
            storeId: a.store.id,
            productId: a.milk.id,
            unitId: a.pcs.id,
            productNameSnapshot: a.milk.name,
            unitSymbolSnapshot: "pcs",
            orderedUnitQty: "1.000",
            actualUnitQty: "1.000",
            conversionFactor: "1.000000",
            orderedBaseQty: "1.000",
            actualBaseQty: "1.000",
            unitPrice: "50.00",
            taxModeSnapshot: "INCLUSIVE",
            lineTotal: "50.00",
            status: "PACKED",
          },
        },
      },
    });

    // Cancelled online order on Soap -> excluded!
    await prisma.onlineOrder.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        orderNumber: "ONL-A2",
        customerAccountId: a.customerAcct.id,
        fulfillmentType: "PICKUP",
        orderStatus: "CANCELLED",
        paymentMethod: "PAY_AT_STORE",
        paymentStatus: "UNPAID",
        subtotalGross: "30.00",
        grandTotal: "30.00",
        items: {
          create: {
            tenantId: a.biz.id,
            storeId: a.store.id,
            productId: a.soap.id,
            unitId: a.pcs.id,
            productNameSnapshot: a.soap.name,
            unitSymbolSnapshot: "pcs",
            orderedUnitQty: "1.000",
            actualUnitQty: "1.000",
            conversionFactor: "1.000000",
            orderedBaseQty: "1.000",
            actualBaseQty: "1.000",
            unitPrice: "30.00",
            taxModeSnapshot: "INCLUSIVE",
            lineTotal: "30.00",
            status: "CANCELLED",
          },
        },
      },
    });

    // Recompute Shop A via unified orchestrator
    const jobRes = await recomputeStoreRecommendations({
      tenantId: a.biz.id,
      storeId: a.store.id,
    });
    expect(jobRes.popularity.productsRanked).toBe(1); // Only Milk qualifies!

    const popRowA = await prisma.productPopularity.findFirstOrThrow({
      where: { storeId: a.store.id, productId: a.milk.id },
    });
    expect(popRowA.completedOrderCount).toBe(2); // NOT 3 (zero double-counting!)

    const storefrontA = await getPopularProductsForStorefront({
      slug: a.store.slug,
      mode: "bestsellers",
      limit: 6,
    });
    expect(storefrontA.fallbackUsed).toBe(false);
    expect(storefrontA.label).toBe("Popular in This Store");
    expect(storefrontA.items.map((i) => i.product.id)).toEqual([a.milk.id]);

    // Shop B has 0 sales -> honest cold-start fallback strictly showing Shop B products
    await computeAndCachePopularityForStore({ tenantId: b.biz.id, storeId: b.store.id });
    const storefrontB = await getPopularProductsForStorefront({
      slug: b.store.slug,
      mode: "bestsellers",
      limit: 6,
    });
    expect(storefrontB.fallbackUsed).toBe(true);
    expect(storefrontB.label).toBe("Store Picks");
    expect(storefrontB.items.every((i) => [b.milk.id, b.dal.id, b.soap.id].includes(i.product.id))).toBe(true);
    expect(storefrontB.items.map((i) => i.product.id)).not.toContain(a.milk.id);

    // Out-of-stock top seller disappears immediately on read
    await prisma.inventoryBalance.update({
      where: { productId: a.milk.id },
      data: { onHandQty: "0.000" },
    });
    const afterOos = await getPopularProductsForStorefront({
      slug: a.store.slug,
      mode: "bestsellers",
      limit: 6,
    });
    expect(afterOos.items).toEqual([]);
  });
});
