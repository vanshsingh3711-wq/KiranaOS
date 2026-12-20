import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getGuestCartCookieName,
} from "@/modules/online-store/customer-auth.service";
import { recomputeStoreRecommendations } from "@/modules/recommendations/compute-jobs.service";
import * as contentMod from "@/modules/recommendations/content-based.recommender";
import {
  REC_VISITOR_COOKIE_NAME,
  resetEventRateLimits,
} from "@/modules/recommendations/event-tracker.service";
import type { PublicRecommendationResponseDto } from "@/modules/recommendations/candidate-generator";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let getRecRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) => Promise<Response>;
let getBundleRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) => Promise<Response>;
let postEventsRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) => Promise<Response>;

function makeGetReq(pathAndQuery: string, cookie?: string): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(`http://localhost:3000${pathAndQuery}`, {
    method: "GET",
    headers,
  });
}

function makePostJsonReq(path: string, body: unknown, cookie?: string): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function assertNoSensitiveCostFields(payload: unknown) {
  const text = JSON.stringify(payload);
  expect(text).not.toContain("purchasePrice");
  expect(text).not.toContain("weightedAvgCost");
  expect(text).not.toContain("inventoryAssetValue");
}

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

async function seedRichStore(slug: string, code: string, enabled = true) {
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
      storefrontEnabled: enabled,
      onlineOrderingEnabled: enabled,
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
  const saltCat = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Salt", slug: "salt" },
  });
  const bakeryCat = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Bakery", slug: "bakery" },
  });
  const dairyCat = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Dairy", slug: "dairy" },
  });

  const makeSku = async (
    name: string,
    sku: string,
    categoryId: string,
    brand: string,
    price: string,
    onHand = "25.000",
  ) => {
    const p = await prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId,
        name,
        sku,
        brand,
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        defaultSaleUnitId: pcs.id,
        purchasePrice: "12.50",
        mrp: "120.00",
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
        onHandQty: onHand,
        reservedQty: "0.000",
        weightedAvgCost: "12.500000",
        inventoryAssetValue: "312.50",
      },
    });
    return p;
  };

  const tataSalt = await makeSku("Tata Salt Iodized 1kg", "SALT-TATA-1", saltCat.id, "Tata", "28.00");
  const aashirvaadSalt = await makeSku(
    "Aashirvaad Salt Iodized 1kg",
    "SALT-AASH-1",
    saltCat.id,
    "Aashirvaad",
    "26.00",
  );
  const bread = await makeSku("Britannia Bread 400g", "BREAD-400", bakeryCat.id, "Britannia", "45.00");
  const butter = await makeSku("Amul Butter 100g", "BUTTER-100", dairyCat.id, "Amul", "58.00");
  const jam = await makeSku("Kissan Mixed Fruit Jam 200g", "JAM-200", bakeryCat.id, "Kissan", "80.00");
  const promoPick = await makeSku("Parle-G Gold Biscuit 80g", "PARLE-80", bakeryCat.id, "Parle", "10.00");
  const excludedSku = await makeSku("Hidden Masala Pack", "EXCL-1", saltCat.id, "Local", "20.00");
  const oosPinSku = await makeSku("Out Of Stock Special", "OOS-1", dairyCat.id, "Amul", "90.00", "0.000");

  return {
    biz,
    store,
    user,
    pcs,
    saltCat,
    bakeryCat,
    dairyCat,
    tataSalt,
    aashirvaadSalt,
    bread,
    butter,
    jam,
    promoPick,
    excludedSku,
    oosPinSku,
  };
}

async function createCompletedSale(
  s: Awaited<ReturnType<typeof seedRichStore>>,
  invoiceNumber: string,
  products: Array<{ id: string; name: string; sellingPrice: { toString(): string } }>,
) {
  const total = products
    .reduce((acc, p) => acc + Number(p.sellingPrice.toString()), 0)
    .toFixed(2);
  const sale = await prisma.sale.create({
    data: {
      tenantId: s.biz.id,
      storeId: s.store.id,
      invoiceNumber,
      status: "COMPLETED",
      subtotalGross: total,
      taxableAmount: total,
      grandTotal: total,
      paidAmount: total,
      cashierUserId: s.user.id,
    },
  });
  for (const p of products) {
    const price = p.sellingPrice.toString();
    await prisma.saleItem.create({
      data: {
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
        unitPrice: price,
        mrpSnapshot: price,
        taxModeSnapshot: "INCLUSIVE",
        taxableAmount: price,
        taxAmount: "0.00",
        lineTotal: price,
      },
    });
  }
}

async function createCustomerSessionCookie(phone: string) {
  const acct = await prisma.customerAccount.create({
    data: { phone, fullName: "Signed In Customer" },
  });
  const rawToken = randomBytes(24).toString("hex");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  await prisma.customerSession.create({
    data: {
      customerAccountId: acct.id,
      tokenHash,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  return {
    acct,
    cookie: `${CUSTOMER_SESSION_COOKIE_NAME}=${rawToken}`,
  };
}

describe("Recommendation Engine Phase 5 — Hybrid Ranker & Public API (Integration)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;
    const recRoute = await import("@/app/api/public/store/[slug]/recommendations/route");
    getRecRoute = recRoute.GET;
    const bundleRoute = await import("@/app/api/public/store/[slug]/recommendations/bundle/route");
    getBundleRoute = bundleRoute.GET;
    const evRoute = await import("@/app/api/public/store/[slug]/events/route");
    postEventsRoute = evRoute.POST;
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    resetEventRateLimits();
    await cleanDb();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanDb();
    await prisma.$disconnect();
  });

  it("serves all 6 semantic recommendation types + bundle endpoint with zero cost leakage", async () => {
    const a = await seedRichStore("hyb-store-a", "HYBA");
    const b = await seedRichStore("hyb-store-b", "HYBB");

    // Seed co-purchase baskets: Bread + Butter + Jam (3x), Bread + Butter (1x), plus unrelated Salt baskets so lift > 1.1
    await createCompletedSale(a, "INV-H-1", [a.bread, a.butter, a.jam]);
    await createCompletedSale(a, "INV-H-2", [a.bread, a.butter, a.jam]);
    await createCompletedSale(a, "INV-H-3", [a.bread, a.butter, a.jam]);
    await createCompletedSale(a, "INV-H-4", [a.bread, a.butter]);
    await createCompletedSale(a, "INV-H-5", [a.tataSalt]);
    await createCompletedSale(a, "INV-H-6", [a.aashirvaadSalt]);
    await createCompletedSale(a, "INV-H-7", [a.tataSalt, a.promoPick]);

    // Seed a signed-in customer with an online order for Bread
    const { acct, cookie: custCookie } = await createCustomerSessionCookie("919800001122");
    await prisma.onlineOrder.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        orderNumber: "ONL-H-1",
        customerAccountId: acct.id,
        fulfillmentType: "PICKUP",
        orderStatus: "DELIVERED",
        paymentMethod: "PAY_AT_STORE",
        paymentStatus: "PAID",
        subtotalGross: "45.00",
        grandTotal: "45.00",
        deliveredAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
        items: {
          create: {
            tenantId: a.biz.id,
            storeId: a.store.id,
            productId: a.bread.id,
            unitId: a.pcs.id,
            productNameSnapshot: a.bread.name,
            unitSymbolSnapshot: "pcs",
            orderedUnitQty: "1.000",
            actualUnitQty: "1.000",
            conversionFactor: "1.000000",
            orderedBaseQty: "1.000",
            actualBaseQty: "1.000",
            unitPrice: "45.00",
            taxModeSnapshot: "INCLUSIVE",
            lineTotal: "45.00",
            status: "PACKED",
          },
        },
      },
    });

    // Seed guest cart containing Bread + Butter to test COMPLETE_YOUR_BASKET exclusion
    const guestToken = `gt-${randomUUID()}`;
    const guestCartCookie = `${getGuestCartCookieName(a.store.id)}=${guestToken}`;
    const cart = await prisma.onlineCart.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        guestToken,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await prisma.onlineCartItem.createMany({
      data: [
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          cartId: cart.id,
          productId: a.bread.id,
          unitId: a.pcs.id,
          unitQty: "1.000",
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          cartId: cart.id,
          productId: a.butter.id,
          unitId: a.pcs.id,
          unitQty: "1.000",
        },
      ],
    });

    // Run full tenant recommendation recompute
    await recomputeStoreRecommendations({ tenantId: a.biz.id, storeId: a.store.id });

    // 1. SIMILAR_PRODUCTS: Tata Salt -> Aashirvaad Salt (excludes source Tata Salt)
    const simRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=SIMILAR_PRODUCTS&productId=${a.tataSalt.id}`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(simRes.status).toBe(200);
    expect(simRes.headers.get("cache-control")).toBe("no-store");
    const simData = (await simRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(simData);
    expect(simData.impressionGroupId).toBeTruthy();
    expect(simData.items.map((i) => i.product.id)).toContain(a.aashirvaadSalt.id);
    expect(simData.items.map((i) => i.product.id)).not.toContain(a.tataSalt.id);

    // 2. FREQUENTLY_BOUGHT_TOGETHER: Bread -> Butter & Jam
    const fbtRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=FREQUENTLY_BOUGHT_TOGETHER&productId=${a.bread.id}`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(fbtRes.status).toBe(200);
    const fbtData = (await fbtRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(fbtData);
    expect(fbtData.items.map((i) => i.product.id)).toContain(a.butter.id);
    expect(fbtData.items.map((i) => i.product.id)).toContain(a.jam.id);
    expect(fbtData.items.map((i) => i.product.id)).not.toContain(a.bread.id);

    // 3. COMPLETE_YOUR_BASKET: Bread + Butter in cart -> Jam recommended, Bread/Butter excluded
    const basketRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=COMPLETE_YOUR_BASKET`, guestCartCookie),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(basketRes.status).toBe(200);
    const basketData = (await basketRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(basketData);
    const basketIds = basketData.items.map((i) => i.product.id);
    expect(basketIds).toContain(a.jam.id);
    expect(basketIds).not.toContain(a.bread.id);
    expect(basketIds).not.toContain(a.butter.id);

    // 4. BUY_AGAIN (signed-in customer -> Bread)
    const buyAgainRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=BUY_AGAIN`, custCookie),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(buyAgainRes.status).toBe(200);
    const buyAgainData = (await buyAgainRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(buyAgainData);
    expect(buyAgainData.items.map((i) => i.product.id)).toEqual([a.bread.id]);

    // 5. POPULAR_IN_STORE
    const popRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=POPULAR_IN_STORE`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(popRes.status).toBe(200);
    const popData = (await popRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(popData);
    expect(popData.items.length).toBeGreaterThan(0);
    expect(popData.fallbackUsed).toBe(false);

    // 6. PERSONALIZED (signed-in uses hybrid_personalized_v1)
    const persRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=PERSONALIZED&limit=6`, custCookie),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(persRes.status).toBe(200);
    const persData = (await persRes.json()).data as PublicRecommendationResponseDto;
    assertNoSensitiveCostFields(persData);
    expect(persData.algorithm).toBe("hybrid_personalized_v1");
    expect(persData.fallbackUsed).toBe(false);
    expect(persData.items.length).toBeGreaterThan(0);

    // Bundle endpoint fetches multiple sections in parallel
    const bundleRes = await getBundleRoute(
      makeGetReq(
        `/api/public/store/${a.store.slug}/recommendations/bundle?sections=SIMILAR_PRODUCTS,FREQUENTLY_BOUGHT_TOGETHER,POPULAR_IN_STORE&productId=${a.bread.id}&limit=4`,
      ),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()).data as {
      sections: Record<string, PublicRecommendationResponseDto>;
    };
    assertNoSensitiveCostFields(bundleJson);
    expect(Object.keys(bundleJson.sections).sort()).toEqual([
      "FREQUENTLY_BOUGHT_TOGETHER",
      "POPULAR_IN_STORE",
      "SIMILAR_PRODUCTS",
    ]);

    // Cross-tenant safety: asking Store A for Store B's product returns no Store B products
    const crossRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=SIMILAR_PRODUCTS&productId=${b.tataSalt.id}`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(crossRes.status).toBe(200);
    const crossData = (await crossRes.json()).data as PublicRecommendationResponseDto;
    expect(crossData.items.map((i) => i.product.id)).not.toContain(b.aashirvaadSalt.id);
    expect(crossData.items.map((i) => i.product.id)).not.toContain(b.tataSalt.id);
  });

  it("applies merchant PIN (skipping out-of-stock), EXCLUDE, and PROMOTE rules cleanly", async () => {
    const a = await seedRichStore("rules-store-a", "RULA");
    await createCompletedSale(a, "INV-R-1", [a.bread, a.butter]);
    await createCompletedSale(a, "INV-R-2", [a.bread, a.butter]);

    await prisma.merchantRecommendationRule.createMany({
      data: [
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          recommendationType: "POPULAR_IN_STORE",
          action: "PIN",
          targetProductId: a.promoPick.id,
          priority: 1,
          isActive: true,
          createdByUserId: a.user.id,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          recommendationType: "POPULAR_IN_STORE",
          action: "PIN",
          targetProductId: a.oosPinSku.id,
          priority: 0,
          isActive: true,
          createdByUserId: a.user.id,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          recommendationType: null,
          action: "EXCLUDE",
          targetProductId: a.excludedSku.id,
          priority: 1,
          isActive: true,
          createdByUserId: a.user.id,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          recommendationType: null,
          action: "EXCLUDE",
          targetProductId: a.butter.id,
          priority: 1,
          isActive: true,
          createdByUserId: a.user.id,
        },
      ],
    });

    await recomputeStoreRecommendations({ tenantId: a.biz.id, storeId: a.store.id });

    const popRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=POPULAR_IN_STORE&limit=6`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(popRes.status).toBe(200);
    const popData = (await popRes.json()).data as PublicRecommendationResponseDto;
    const ids = popData.items.map((i) => i.product.id);
    // In-stock pin appears first; out-of-stock pin skipped; excluded SKUs absent
    expect(ids[0]).toBe(a.promoPick.id);
    expect(popData.items[0]?.reasonCode).toBe("MERCHANT_PIN");
    expect(ids).not.toContain(a.oosPinSku.id);
    expect(ids).not.toContain(a.excludedSku.id);
    expect(ids).not.toContain(a.butter.id);

    // Global EXCLUDE also blocks excludedSku from SIMILAR_PRODUCTS for Tata Salt
    const simRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=SIMILAR_PRODUCTS&productId=${a.tataSalt.id}`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    const simIds = ((await simRes.json()).data as PublicRecommendationResponseDto).items.map(
      (i) => i.product.id,
    );
    expect(simIds).not.toContain(a.excludedSku.id);
  });

  it("handles cold-start guests honestly, guest-with-events via hybrid fusion, 404 disabled stores, and graceful errors", async () => {
    const a = await seedRichStore("cold-store-a", "CLDA", true);
    const disabled = await seedRichStore("disabled-store", "DISA", false);

    // Cold-start guest with zero sales and zero events -> honest fallbackUsed: true ("Store Picks")
    const coldRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=PERSONALIZED&limit=4`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(coldRes.status).toBe(200);
    const coldData = (await coldRes.json()).data as PublicRecommendationResponseDto;
    expect(coldData.fallbackUsed).toBe(true);
    expect(coldData.label).toBe("Store Picks");

    // Anonymous guest logs a view event on Tata Salt -> receives personalized hybrid recs
    const evRes = await postEventsRoute(
      makePostJsonReq(`/api/public/store/${a.store.slug}/events`, {
        events: [{ eventType: "PRODUCT_VIEWED", clientEventId: "guest-v-1", productId: a.tataSalt.id }],
      }),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(evRes.status).toBe(202);
    const visitorId =
      (evRes.headers.get("set-cookie") ?? "").match(
        new RegExp(`${REC_VISITOR_COOKIE_NAME}=([^;]+)`),
      )?.[1] ?? "";
    expect(visitorId).toBeTruthy();

    await recomputeStoreRecommendations({ tenantId: a.biz.id, storeId: a.store.id });

    const guestPersRes = await getRecRoute(
      makeGetReq(
        `/api/public/store/${a.store.slug}/recommendations?type=PERSONALIZED&limit=4`,
        `${REC_VISITOR_COOKIE_NAME}=${visitorId}`,
      ),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(guestPersRes.status).toBe(200);
    const guestPersData = (await guestPersRes.json()).data as PublicRecommendationResponseDto;
    expect(guestPersData.algorithm).toBe("hybrid_personalized_v1");
    expect(guestPersData.fallbackUsed).toBe(false);
    expect(guestPersData.items.map((i) => i.product.id)).toContain(a.aashirvaadSalt.id);

    // Disabled / unknown storefront -> 404
    const disRes = await getRecRoute(
      makeGetReq(`/api/public/store/${disabled.store.slug}/recommendations?type=POPULAR_IN_STORE`),
      { params: Promise.resolve({ slug: disabled.store.slug }) },
    );
    expect(disRes.status).toBe(404);

    const missingRes = await getBundleRoute(
      makeGetReq(`/api/public/store/does-not-exist-xyz/recommendations/bundle?sections=POPULAR_IN_STORE`),
      { params: Promise.resolve({ slug: "does-not-exist-xyz" }) },
    );
    expect(missingRes.status).toBe(404);

    // Simulated recommender exception degrades gracefully to empty items without crashing storefront
    const spy = vi
      .spyOn(contentMod, "getSimilarProductsForStorefront")
      .mockRejectedValueOnce(new Error("simulated DB blip"));
    const degRes = await getRecRoute(
      makeGetReq(`/api/public/store/${a.store.slug}/recommendations?type=SIMILAR_PRODUCTS&productId=${a.tataSalt.id}`),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(degRes.status).toBe(200);
    const degData = (await degRes.json()).data as PublicRecommendationResponseDto;
    expect(degData.items).toEqual([]);
    expect(degData.fallbackUsed).toBe(true);
    expect(degData.algorithm).toBe("degraded_fallback_v1");
    spy.mockRestore();
  });
});
