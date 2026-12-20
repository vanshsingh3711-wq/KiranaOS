import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient, UserRole } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import {
  ATTRIBUTION_DISCLAIMER,
  resetRecomputeRateLimits,
} from "@/modules/recommendations/analytics.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let configRoute: typeof import("@/app/api/v1/recommendations/config/route");
let rulesRoute: typeof import("@/app/api/v1/recommendations/rules/route");
let ruleIdRoute: typeof import("@/app/api/v1/recommendations/rules/[id]/route");
let relationsRoute: typeof import("@/app/api/v1/recommendations/relations/route");
let relationIdRoute: typeof import("@/app/api/v1/recommendations/relations/[id]/route");
let recomputeRoute: typeof import("@/app/api/v1/recommendations/recompute/route");
let analyticsRoute: typeof import("@/app/api/v1/recommendations/analytics/route");

function makeReq(
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  headers.set("cookie", cookie);
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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

async function createSessionForUser(userId: string, storeId: string) {
  const raw = randomBytes(24).toString("hex");
  const tokenHash = createHash("sha256").update(raw).digest("hex");
  await prisma.session.create({
    data: {
      userId,
      storeId,
      tokenHash,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
  return `${SESSION_COOKIE_NAME}=${raw}`;
}

async function seedMerchantTenant(slug: string, code: string, onlineStoreEnabled: boolean) {
  const biz = await prisma.business.create({
    data: {
      name: `Biz ${code}`,
      slug: `biz-${slug}`,
      planCode: onlineStoreEnabled ? "CORE_ONLINE" : "CORE",
      status: "ACTIVE",
    },
  });
  await prisma.subscription.create({
    data: {
      tenantId: biz.id,
      planCode: onlineStoreEnabled ? "CORE_ONLINE" : "CORE",
      status: "ACTIVE",
    },
  });
  await prisma.featureEntitlement.create({
    data: { tenantId: biz.id, featureKey: "online_store", enabled: onlineStoreEnabled },
  });
  const store = await prisma.store.create({
    data: {
      businessId: biz.id,
      name: `Store ${code}`,
      code,
      slug,
      isActive: true,
      storefrontEnabled: onlineStoreEnabled,
      onlineOrderingEnabled: onlineStoreEnabled,
    },
  });

  const makeUser = async (username: string, role: UserRole) => {
    const user = await prisma.user.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        fullName: `${role} ${code}`,
        username,
        passwordHash: "not-used",
        role,
        isActive: true,
      },
    });
    const cookie = await createSessionForUser(user.id, store.id);
    return { user, cookie };
  };

  const owner = await makeUser(`owner_${code.toLowerCase()}`, "OWNER");
  const cashier = await makeUser(`cashier_${code.toLowerCase()}`, "CASHIER");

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
    data: { tenantId: biz.id, storeId: store.id, name: "Staples", slug: "staples" },
  });

  const makeProd = async (name: string, sku: string) =>
    prisma.product.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        categoryId: cat.id,
        name,
        sku,
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        defaultSaleUnitId: pcs.id,
        purchasePrice: "20.00",
        mrp: "100.00",
        sellingPrice: "80.00",
        onlineVisible: true,
        isActive: true,
      },
    });

  const tea = await makeProd("Red Label Tea 250g", "TEA-250");
  const biscuit = await makeProd("Parle-G Gold 80g", "PARLE-80");

  return { biz, store, owner, cashier, tea, biscuit };
}

describe("Recommendation Engine Phase 7 — Merchant Controls & Analytics (Integration)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;
    configRoute = await import("@/app/api/v1/recommendations/config/route");
    rulesRoute = await import("@/app/api/v1/recommendations/rules/route");
    ruleIdRoute = await import("@/app/api/v1/recommendations/rules/[id]/route");
    relationsRoute = await import("@/app/api/v1/recommendations/relations/route");
    relationIdRoute = await import("@/app/api/v1/recommendations/relations/[id]/route");
    recomputeRoute = await import("@/app/api/v1/recommendations/recompute/route");
    analyticsRoute = await import("@/app/api/v1/recommendations/analytics/route");
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    resetRecomputeRateLimits();
    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await prisma.$disconnect();
  });

  it("enforces entitlement, RBAC, config audit logging, cross-tenant 404s, and recompute rate limit", async () => {
    const coreOnly = await seedMerchantTenant("core-only-rec", "CORA", false);
    const a = await seedMerchantTenant("merch-rec-a", "MRCA", true);
    const b = await seedMerchantTenant("merch-rec-b", "MRCB", true);

    // Entitlement gate: CORE-only tenant blocked with 403
    const entRes = await configRoute.GET(
      makeReq("GET", "/api/v1/recommendations/config", coreOnly.owner.cookie),
    );
    expect(entRes.status).toBe(403);

    // RBAC gate: CASHIER blocked from mutating config / viewing analytics
    expect(
      (
        await configRoute.PATCH(
          makeReq("PATCH", "/api/v1/recommendations/config", a.cashier.cookie, {
            maxItemsPerSection: 6,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await analyticsRoute.GET(
          makeReq("GET", "/api/v1/recommendations/analytics", a.cashier.cookie),
        )
      ).status,
    ).toBe(403);

    // Config PATCH succeeds and logs AuditLog(RECOMMENDATION_CONFIG_CHANGED)
    const patchRes = await configRoute.PATCH(
      makeReq("PATCH", "/api/v1/recommendations/config", a.owner.cookie, {
        enabledTypes: ["POPULAR_IN_STORE", "SIMILAR_PRODUCTS"],
        maxItemsPerSection: 6,
        minPairCount: 3,
      }),
    );
    expect(patchRes.status).toBe(200);
    const patchData = (await patchRes.json()).data;
    expect(patchData.settings.maxItemsPerSection).toBe(6);
    expect(patchData.settings.minPairCount).toBe(3);

    const audits = await prisma.auditLog.count({
      where: { storeId: a.store.id, action: "RECOMMENDATION_CONFIG_CHANGED" },
    });
    expect(audits).toBe(1);

    // Rules validation: self-ref 400, cross-tenant product 404, valid create + cross-tenant delete 404
    const selfRuleRes = await rulesRoute.POST(
      makeReq("POST", "/api/v1/recommendations/rules", a.owner.cookie, {
        action: "PIN",
        sourceProductId: a.tea.id,
        targetProductId: a.tea.id,
      }),
    );
    expect(selfRuleRes.status).toBe(400);

    const crossRuleRes = await rulesRoute.POST(
      makeReq("POST", "/api/v1/recommendations/rules", a.owner.cookie, {
        action: "PIN",
        targetProductId: b.tea.id,
      }),
    );
    expect(crossRuleRes.status).toBe(404);

    const okRuleRes = await rulesRoute.POST(
      makeReq("POST", "/api/v1/recommendations/rules", a.owner.cookie, {
        action: "PIN",
        recommendationType: "POPULAR_IN_STORE",
        targetProductId: a.tea.id,
        priority: 1,
        note: "Push tea",
      }),
    );
    expect(okRuleRes.status).toBe(201);
    const ruleId = (await okRuleRes.json()).data.id as string;

    const crossDelRule = await ruleIdRoute.DELETE(
      makeReq("DELETE", `/api/v1/recommendations/rules/${ruleId}`, b.owner.cookie),
      { params: Promise.resolve({ id: ruleId }) },
    );
    expect(crossDelRule.status).toBe(404);

    // Relations validation & CRUD
    const selfRelRes = await relationsRoute.POST(
      makeReq("POST", "/api/v1/recommendations/relations", a.owner.cookie, {
        sourceProductId: a.tea.id,
        targetProductId: a.tea.id,
        relationType: "COMPLEMENTARY",
      }),
    );
    expect(selfRelRes.status).toBe(400);

    const crossRelRes = await relationsRoute.POST(
      makeReq("POST", "/api/v1/recommendations/relations", a.owner.cookie, {
        sourceProductId: a.tea.id,
        targetProductId: b.biscuit.id,
        relationType: "COMPLEMENTARY",
      }),
    );
    expect(crossRelRes.status).toBe(404);

    const okRelRes = await relationsRoute.POST(
      makeReq("POST", "/api/v1/recommendations/relations", a.owner.cookie, {
        sourceProductId: a.tea.id,
        targetProductId: a.biscuit.id,
        relationType: "COMPLEMENTARY",
      }),
    );
    expect(okRelRes.status).toBe(201);
    const relId = (await okRelRes.json()).data.id as string;

    const crossDelRel = await relationIdRoute.DELETE(
      makeReq("DELETE", `/api/v1/recommendations/relations/${relId}`, b.owner.cookie),
      { params: Promise.resolve({ id: relId }) },
    );
    expect(crossDelRel.status).toBe(404);

    // Manual recompute rate limit: 1st succeeds, immediate 2nd returns 429
    const rec1 = await recomputeRoute.POST(
      makeReq("POST", "/api/v1/recommendations/recompute", a.owner.cookie),
    );
    expect(rec1.status).toBe(200);
    const rec2 = await recomputeRoute.POST(
      makeReq("POST", "/api/v1/recommendations/recompute", a.owner.cookie),
    );
    expect(rec2.status).toBe(429);
  });

  it("computes accurate CTR/ATC/attributed revenue with zero raw PII and strict tenant isolation", async () => {
    const a = await seedMerchantTenant("an-store-a", "ANSA", true);
    const b = await seedMerchantTenant("an-store-b", "ANSB", true);

    const visitorA = "secret-visitor-hash-a";
    const visitorB = "secret-visitor-hash-b";
    const grpA = randomUUID();
    const grpB = randomUUID();
    const orderA = randomUUID();

    // Store A: 4 impressions, 2 clicks, 1 cart add, 1 attributed purchase (2 x ₹80 = ₹160)
    await prisma.recommendationImpression.createMany({
      data: [
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          impressionGroupId: grpA,
          recommendationType: "POPULAR_IN_STORE",
          algorithm: "popularity_30d_v1",
          reasonCode: "BEST_SELLER",
          productId: a.tea.id,
          position: 1,
          anonVisitorId: visitorA,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          impressionGroupId: grpA,
          recommendationType: "POPULAR_IN_STORE",
          algorithm: "popularity_30d_v1",
          reasonCode: "BEST_SELLER",
          productId: a.biscuit.id,
          position: 2,
          anonVisitorId: visitorA,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          impressionGroupId: randomUUID(),
          recommendationType: "SIMILAR_PRODUCTS",
          algorithm: "content_similarity_v1",
          reasonCode: "SAME_CAT",
          productId: a.biscuit.id,
          position: 1,
          anonVisitorId: "visitor-a-2",
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          impressionGroupId: randomUUID(),
          recommendationType: "SIMILAR_PRODUCTS",
          algorithm: "content_similarity_v1",
          reasonCode: "SAME_CAT",
          productId: a.tea.id,
          position: 2,
          anonVisitorId: "visitor-a-2",
        },
      ],
    });

    await prisma.productEvent.createMany({
      data: [
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "RECOMMENDATION_CLICKED",
          recommendationType: "POPULAR_IN_STORE",
          productId: a.tea.id,
          anonVisitorId: visitorA,
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "RECOMMENDATION_CLICKED",
          recommendationType: "SIMILAR_PRODUCTS",
          productId: a.biscuit.id,
          anonVisitorId: "visitor-a-2",
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "ADDED_TO_CART",
          recommendationType: "POPULAR_IN_STORE",
          productId: a.tea.id,
          anonVisitorId: visitorA,
          quantity: "2.000",
          unitPrice: "80.00",
        },
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "PRODUCT_PURCHASED",
          productId: a.tea.id,
          orderId: orderA,
          anonVisitorId: visitorA,
          quantity: "2.000",
          unitPrice: "80.00",
        },
        // Raw search log that must NEVER appear in merchant analytics JSON
        {
          tenantId: a.biz.id,
          storeId: a.store.id,
          eventType: "PRODUCT_SEARCHED",
          searchQuery: "private customer search term",
          anonVisitorId: visitorA,
        },
      ],
    });

    // Store B noisy activity (must NEVER leak into Store A analytics)
    await prisma.recommendationImpression.create({
      data: {
        tenantId: b.biz.id,
        storeId: b.store.id,
        impressionGroupId: grpB,
        recommendationType: "POPULAR_IN_STORE",
        algorithm: "popularity_30d_v1",
        reasonCode: "BEST_SELLER",
        productId: b.tea.id,
        position: 1,
        anonVisitorId: visitorB,
      },
    });
    await prisma.productEvent.create({
      data: {
        tenantId: b.biz.id,
        storeId: b.store.id,
        eventType: "PRODUCT_PURCHASED",
        recommendationType: "POPULAR_IN_STORE",
        productId: b.tea.id,
        orderId: randomUUID(),
        anonVisitorId: visitorB,
        quantity: "10.000",
        unitPrice: "99.00",
      },
    });

    const res = await analyticsRoute.GET(
      makeReq("GET", "/api/v1/recommendations/analytics", a.owner.cookie),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()).data;

    expect(json.summary.impressions).toBe(4);
    expect(json.summary.clicks).toBe(2);
    expect(json.summary.ctr).toBe(0.5);
    expect(json.summary.attributedCartAdds).toBe(1);
    expect(json.summary.addToCartRate).toBe(0.5);
    expect(json.summary.attributedOrders).toBe(1);
    expect(json.summary.attributedRevenue).toBe(160);
    expect(json.summary.attributedAov).toBe(160);
    expect(json.summary.uniqueVisitors).toBe(2);
    expect(json.summary.revenuePerVisitor).toBe(80);
    expect(json.disclaimer).toBe(ATTRIBUTION_DISCLAIMER);

    // Zero raw browsing / PII fields leaked
    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain(visitorA);
    expect(serialized).not.toContain(visitorB);
    expect(serialized).not.toContain("private customer search term");
    expect(serialized).not.toContain("anonVisitorId");
    expect(serialized).not.toContain("customerAccountId");
  });
});
