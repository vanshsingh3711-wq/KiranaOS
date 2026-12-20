import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { recomputeStoreRecommendations } from "@/modules/recommendations/compute-jobs.service";
import {
  purgeExpiredRecommendationEvents,
  REC_VISITOR_COOKIE_NAME,
  recordServerPurchaseEvents,
  resetEventRateLimits,
} from "@/modules/recommendations/event-tracker.service";
import {
  getBuyAgainProductsForStorefront,
  getPersonalizedSignalsForActor,
} from "@/modules/recommendations/personalized.recommender";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let postEventsRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) => Promise<Response>;

function makeEventReq(slug: string, body: unknown, cookie?: string): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(`http://localhost:3000/api/public/store/${slug}/events`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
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
    data: { tenantId: biz.id, storeId: store.id, name: "Dairy", slug: "dairy" },
  });

  const makeSku = async (name: string, sku: string, price: string) => {
    const p = await prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId: cat.id,
        name,
        sku,
        brand: "Amul",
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
        onHandQty: "30.000",
        reservedQty: "0.000",
        weightedAvgCost: "10.000000",
        inventoryAssetValue: "300.00",
      },
    });
    return p;
  };

  const milk = await makeSku("Amul Milk 1L", "MILK-1L", "66.00");
  const curd = await makeSku("Amul Curd 400g", "CURD-400", "52.00");
  return { biz, store, user, pcs, cat, milk, curd };
}

describe("Recommendation Engine Phase 4 — Event Tracking & Personalization (Integration)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;
    const evRoute = await import("@/app/api/public/store/[slug]/events/route");
    postEventsRoute = evRoute.POST;
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    resetEventRateLimits();
    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await prisma.$disconnect();
  });

  it("mints guest cookie, deduplicates events, blocks forged purchases, drops cross-tenant IDs, and purges >90d logs", async () => {
    const a = await seedStore("ev-store-a", "EVA");
    const b = await seedStore("ev-store-b", "EVB");

    // Client-forged PRODUCT_PURCHASED rejected by Zod validation
    const forgedRes = await postEventsRoute(
      makeEventReq(a.store.slug, {
        events: [{ eventType: "PRODUCT_PURCHASED", productId: a.milk.id }],
      }),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(forgedRes.status).toBe(400);

    // Valid event batch + duplicate clientEventId + cross-tenant product ID
    const groupId = randomUUID();
    const firstRes = await postEventsRoute(
      makeEventReq(a.store.slug, {
        events: [
          { eventType: "PRODUCT_VIEWED", clientEventId: "evt-view-1", productId: a.milk.id },
          { eventType: "PRODUCT_VIEWED", clientEventId: "evt-view-1", productId: a.milk.id },
          { eventType: "ADDED_TO_CART", clientEventId: "evt-cross-1", productId: b.milk.id },
        ],
        impressions: [
          {
            impressionGroupId: groupId,
            recommendationType: "POPULAR_IN_STORE",
            algorithm: "popularity_30d_v1",
            items: [{ productId: a.milk.id, position: 1, reasonCode: "BEST_SELLER" }],
          },
        ],
      }),
      { params: Promise.resolve({ slug: a.store.slug }) },
    );
    expect(firstRes.status).toBe(202);
    const setCookie = firstRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${REC_VISITOR_COOKIE_NAME}=`);
    const rawVisitorId = setCookie.match(new RegExp(`${REC_VISITOR_COOKIE_NAME}=([^;]+)`))?.[1] ?? "";

    const body = (await firstRes.json()).data as {
      accepted: number;
      deduplicated: number;
      droppedCrossTenant: number;
      impressionsAccepted: number;
    };
    expect(body.accepted).toBe(1);
    expect(body.deduplicated).toBe(1);
    expect(body.droppedCrossTenant).toBe(1);
    expect(body.impressionsAccepted).toBe(1);

    // Anonymous guest gets interaction signals strictly in Store A, never Buy Again
    const guestSignals = await getPersonalizedSignalsForActor({
      tenantId: a.biz.id,
      storeId: a.store.id,
      anonVisitorId: rawVisitorId,
    });
    expect(guestSignals.isSignedIn).toBe(false);
    expect(guestSignals.recentProductIds).toContain(a.milk.id);

    const guestBuyAgain = await getBuyAgainProductsForStorefront({
      slug: a.store.slug,
      customerAccountId: null,
    });
    expect(guestBuyAgain.items).toEqual([]);

    // Retention purge deletes strictly rows older than 90 days
    const oldDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000);
    await prisma.productEvent.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        eventType: "PRODUCT_VIEWED",
        productId: a.curd.id,
        occurredAt: oldDate,
      },
    });
    const purgeRes = await purgeExpiredRecommendationEvents(
      { tenantId: a.biz.id, storeId: a.store.id },
      90,
    );
    expect(purgeRes.deletedEvents).toBe(1);
    expect(await prisma.productEvent.count({ where: { storeId: a.store.id } })).toBe(1);
  });

  it("never implicitly merges unverified Udhaar phone sales into online BUY_AGAIN", async () => {
    const a = await seedStore("priv-store-a", "PRVA");
    const onlineAcct = await prisma.customerAccount.create({
      data: { phone: "919876543210", fullName: "Online Buyer" },
    });
    // Merchant POS Udhaar customer with the SAME phone number — NOT verified linked!
    const posCustomer = await prisma.customer.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        name: "Khata Customer",
        phone: "9876543210",
        passbookToken: `pbk-${randomUUID().slice(0, 20)}`,
      },
    });
    const posSale = await prisma.sale.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        invoiceNumber: "INV-KHATA-1",
        customerId: posCustomer.id,
        status: "COMPLETED",
        subtotalGross: "52.00",
        taxableAmount: "52.00",
        grandTotal: "52.00",
        paidAmount: "52.00",
        cashierUserId: a.user.id,
      },
    });
    await prisma.saleItem.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        saleId: posSale.id,
        productId: a.curd.id,
        unitId: a.pcs.id,
        productNameSnapshot: a.curd.name,
        unitSymbolSnapshot: "pcs",
        unitQty: "1.000",
        conversionFactor: "1.000000",
        baseQty: "1.000",
        unitPrice: "52.00",
        mrpSnapshot: "60.00",
        taxModeSnapshot: "INCLUSIVE",
        taxableAmount: "52.00",
        taxAmount: "0.00",
        lineTotal: "52.00",
      },
    });

    // Online order for Milk only
    await prisma.onlineOrder.create({
      data: {
        tenantId: a.biz.id,
        storeId: a.store.id,
        orderNumber: "ONL-PRIV-1",
        customerAccountId: onlineAcct.id,
        fulfillmentType: "PICKUP",
        orderStatus: "DELIVERED",
        paymentMethod: "PAY_AT_STORE",
        paymentStatus: "PAID",
        subtotalGross: "66.00",
        grandTotal: "66.00",
        deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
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
            unitPrice: "66.00",
            taxModeSnapshot: "INCLUSIVE",
            lineTotal: "66.00",
            status: "PACKED",
          },
        },
      },
    });

    // Server-side purchase attribution hook is idempotent
    const idemOrderId = randomUUID();
    const p1 = await recordServerPurchaseEvents({
      tenantId: a.biz.id,
      storeId: a.store.id,
      customerAccountId: onlineAcct.id,
      orderId: idemOrderId,
      items: [{ productId: a.milk.id, quantity: 1, unitPrice: 66 }],
    });
    const p2 = await recordServerPurchaseEvents({
      tenantId: a.biz.id,
      storeId: a.store.id,
      customerAccountId: onlineAcct.id,
      orderId: idemOrderId,
      items: [{ productId: a.milk.id, quantity: 1, unitPrice: 66 }],
    });
    expect(p1).toBe(1);
    expect(p2).toBe(0);

    await recomputeStoreRecommendations({ tenantId: a.biz.id, storeId: a.store.id });

    const buyAgain = await getBuyAgainProductsForStorefront({
      slug: a.store.slug,
      customerAccountId: onlineAcct.id,
      limit: 6,
    });
    // MUST include Milk (online order), MUST NOT include Curd (unverified POS phone match!)
    expect(buyAgain.items.map((i) => i.product.id)).toEqual([a.milk.id]);
  });
});
