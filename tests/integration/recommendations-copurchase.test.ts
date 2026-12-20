import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import {
  getCompleteYourBasketForStorefront,
  getFrequentlyBoughtTogetherForStorefront,
} from "@/modules/recommendations/association.recommender";
import { recomputeStoreRecommendations } from "@/modules/recommendations/compute-jobs.service";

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
      passwordHash: "not-used",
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
  const cat = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Breakfast", slug: "breakfast" },
  });

  const makeSku = async (name: string, sku: string, price: string, qty = "20.000") => {
    const p = await prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId: cat.id,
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
        inventoryAssetValue: "200.00",
      },
    });
    return p;
  };

  const bread = await makeSku("Brown Bread", "BREAD-1", "45.00");
  const butter = await makeSku("Amul Butter", "BUTTER-1", "58.00");
  const jam = await makeSku("Mixed Fruit Jam", "JAM-1", "90.00");
  const tea = await makeSku("Red Label Tea", "TEA-1", "145.00");
  const soap = await makeSku("Lifebuoy Soap", "SOAP-1", "36.00");
  return { biz, store, user, pcs, bread, butter, jam, tea, soap };
}

describe("Recommendation Engine Phase 3 — Co-Purchase Integration & Isolation", () => {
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

  it("persists qualifying co-purchases strictly per tenant, serves FBT & Complete Your Basket, excludes cart items, and stays honest on cold start", async () => {
    const a = await seedStore("basket-store-a", "BSK-A");
    const b = await seedStore("basket-store-b", "BSK-B");
    const now = new Date();
    const saleDate = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);

    const insertBasket = async (
      s: Awaited<ReturnType<typeof seedStore>>,
      inv: string,
      status: "COMPLETED" | "CANCELLED",
      products: Array<{ id: string; name: string }>,
    ) => {
      const sale = await prisma.sale.create({
        data: {
          tenantId: s.biz.id,
          storeId: s.store.id,
          invoiceNumber: inv,
          status,
          saleDate,
          subtotalGross: "150.00",
          taxableAmount: "150.00",
          grandTotal: "150.00",
          paidAmount: "150.00",
          cashierUserId: s.user.id,
        },
      });
      await prisma.saleItem.createMany({
        data: products.map((p) => ({
          tenantId: s.biz.id,
          storeId: s.store.id,
          saleId: sale.id,
          productId: p.id,
          unitId: s.pcs.id,
          productNameSnapshot: p.name,
          unitSymbolSnapshot: "pcs",
          unitQty: "1.000",
          conversionFactor: "1.000000",
          baseQty: "1.000",
          unitPrice: "50.00",
          mrpSnapshot: "60.00",
          taxModeSnapshot: "INCLUSIVE",
          taxableAmount: "50.00",
          taxAmount: "0.00",
          lineTotal: "50.00",
        })),
      });
    };

    // 3 Bread+Butter+Jam baskets + 3 unrelated Soap/Tea baskets (so lift > 1.1!)
    await insertBasket(a, "INV-1", "COMPLETED", [a.bread, a.butter, a.jam]);
    await insertBasket(a, "INV-2", "COMPLETED", [a.bread, a.butter, a.jam]);
    await insertBasket(a, "INV-3", "COMPLETED", [a.bread, a.butter, a.jam]);
    await insertBasket(a, "INV-4", "COMPLETED", [a.tea]);
    await insertBasket(a, "INV-5", "COMPLETED", [a.soap]);
    await insertBasket(a, "INV-6", "COMPLETED", [a.tea]);
    // Cancelled bread+soap basket must NOT pollute co-purchase associations
    await insertBasket(a, "INV-7", "CANCELLED", [a.bread, a.soap]);
    await insertBasket(a, "INV-8", "CANCELLED", [a.bread, a.soap]);

    const resA = await recomputeStoreRecommendations({
      tenantId: a.biz.id,
      storeId: a.store.id,
    });
    expect(resA.coPurchase.pairsCached).toBe(6); // 3 unordered pairs * 2 directions

    const fbtBread = await getFrequentlyBoughtTogetherForStorefront({
      slug: a.store.slug,
      productId: a.bread.id,
      limit: 4,
    });
    expect(fbtBread.fallbackUsed).toBe(false);
    expect(fbtBread.items.map((i) => i.product.id)).toEqual(
      expect.arrayContaining([a.butter.id, a.jam.id]),
    );
    expect(fbtBread.items.map((i) => i.product.id)).not.toContain(a.bread.id);
    expect(fbtBread.items.map((i) => i.product.id)).not.toContain(a.soap.id);
    expect(fbtBread.items.map((i) => i.product.id)).not.toContain(b.butter.id);

    // Cart holds Bread + Butter -> Complete Your Basket suggests Jam, excludes Bread & Butter!
    const basketRec = await getCompleteYourBasketForStorefront({
      slug: a.store.slug,
      cartProductIds: [a.bread.id, a.butter.id],
      limit: 4,
    });
    expect(basketRec.fallbackUsed).toBe(false);
    expect(basketRec.items[0]?.product.id).toBe(a.jam.id);
    expect(basketRec.items.map((i) => i.product.id)).not.toContain(a.bread.id);
    expect(basketRec.items.map((i) => i.product.id)).not.toContain(a.butter.id);

    // Out-of-stock Jam drops from Complete Your Basket live on read
    await prisma.inventoryBalance.update({
      where: { productId: a.jam.id },
      data: { onHandQty: "0.000" },
    });
    const basketAfterOos = await getCompleteYourBasketForStorefront({
      slug: a.store.slug,
      cartProductIds: [a.bread.id, a.butter.id],
      limit: 4,
    });
    expect(basketAfterOos.items.map((i) => i.product.id)).not.toContain(a.jam.id);

    // Shop B has 0 sales -> honest cold start fallback (fallbackUsed: true)
    await recomputeStoreRecommendations({ tenantId: b.biz.id, storeId: b.store.id });
    const fbtColdB = await getFrequentlyBoughtTogetherForStorefront({
      slug: b.store.slug,
      productId: b.tea.id,
      limit: 4,
    });
    expect(fbtColdB.fallbackUsed).toBe(true);
    expect(fbtColdB.items).toEqual([]);

    // Merchant curated COMPLEMENTARY edge gives Shop B immediate cold-start cross-sell
    await prisma.productRelation.create({
      data: {
        tenantId: b.biz.id,
        storeId: b.store.id,
        sourceProductId: b.tea.id,
        targetProductId: b.bread.id,
        relationType: "COMPLEMENTARY",
        weight: "1.0000",
      },
    });
    const fbtCuratedB = await getFrequentlyBoughtTogetherForStorefront({
      slug: b.store.slug,
      productId: b.tea.id,
      limit: 4,
    });
    expect(fbtCuratedB.fallbackUsed).toBe(true);
    expect(fbtCuratedB.label).toBe("Pairs Well With This");
    expect(fbtCuratedB.items.map((i) => i.product.id)).toEqual([b.bread.id]);
  });
});
