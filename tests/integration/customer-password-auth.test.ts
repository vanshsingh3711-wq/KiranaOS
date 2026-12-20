import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getGuestCartCookieName,
  resetAllCustomerPasswordRateLimits,
} from "@/modules/online-store/customer-auth.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let registerRoute: typeof import("@/app/api/public/store/[slug]/auth/password/register/route");
let loginRoute: typeof import("@/app/api/public/store/[slug]/auth/password/login/route");
let setPasswordRoute: typeof import("@/app/api/public/store/[slug]/auth/password/route");

function makePost(path: string, body: unknown, cookie?: string): NextRequest {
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
  await prisma.productUnit.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.unitOfMeasure.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.store.deleteMany({});
  await prisma.business.deleteMany({});
}

async function seedStore() {
  const biz = await prisma.business.create({
    data: { name: "Pin Auth Biz", slug: "pin-auth-biz", planCode: "CORE_ONLINE", status: "ACTIVE" },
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
      name: "Pin Auth Mart",
      code: "PINMART",
      slug: "pin-auth-mart",
      isActive: true,
      storefrontEnabled: true,
      onlineOrderingEnabled: true,
    },
  });
  const pcs = await prisma.unitOfMeasure.create({
    data: { tenantId: biz.id, storeId: store.id, code: "pcs", name: "Piece", symbol: "pcs", isDiscrete: true },
  });
  const cat = await prisma.category.create({
    data: { tenantId: biz.id, storeId: store.id, name: "Dairy", slug: "dairy" },
  });
  const milk = await prisma.product.create({
    data: {
      tenantId: biz.id,
      storeId: store.id,
      categoryId: cat.id,
      name: "Milk 1L",
      sku: "MILK-1",
      baseUnitId: pcs.id,
      defaultPurchaseUnitId: pcs.id,
      defaultSaleUnitId: pcs.id,
      purchasePrice: "50.00",
      mrp: "66.00",
      sellingPrice: "66.00",
      onlineVisible: true,
      isActive: true,
    },
  });
  return { biz, store, pcs, milk };
}

describe("Customer Storefront Phone + PIN/Password Auth (Integration)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;
    registerRoute = await import(
      "@/app/api/public/store/[slug]/auth/password/register/route"
    );
    loginRoute = await import("@/app/api/public/store/[slug]/auth/password/login/route");
    setPasswordRoute = await import("@/app/api/public/store/[slug]/auth/password/route");
  });

  beforeEach(async () => {
    resetAllCustomerPasswordRateLimits();
    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await prisma.$disconnect();
  });

  it("registers with 4-digit PIN, merges guest cart, prevents duplicates, and verifies Argon2id login + lockout", async () => {
    const { biz, store, pcs, milk } = await seedStore();
    const guestToken = `guest_${randomBytes(12).toString("hex")}`;
    const guestCart = await prisma.onlineCart.create({
      data: { tenantId: biz.id, storeId: store.id, guestToken },
    });
    await prisma.onlineCartItem.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        cartId: guestCart.id,
        productId: milk.id,
        unitId: pcs.id,
        unitQty: "2.000",
      },
    });

    // 1. Register with 4-digit PIN
    const regRes = await registerRoute.POST(
      makePost(
        `/api/public/store/${store.slug}/auth/password/register`,
        { phone: "9876543210", password: "1234", fullName: "Priya Demo" },
        `${getGuestCartCookieName(store.id)}=${guestToken}`,
      ),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(regRes.status).toBe(201);
    const regText = await regRes.text();
    expect(regText).not.toContain("passwordHash");
    expect(regRes.headers.get("set-cookie")).toContain(`${CUSTOMER_SESSION_COOKIE_NAME}=`);
    const acctId = JSON.parse(regText).data.customerAccount.id as string;

    // Guest cart merged into customer account
    const mergedCart = await prisma.onlineCart.findFirst({
      where: { storeId: store.id, customerAccountId: acctId },
      include: { items: true },
    });
    expect(mergedCart?.items.length).toBe(1);
    expect(Number(mergedCart?.items[0]?.unitQty)).toBe(2);

    // 2. Duplicate registration blocked with 409
    const dupRes = await registerRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/register`, {
        phone: "9876543210",
        password: "5678",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(dupRes.status).toBe(409);

    // 3. Wrong PIN returns 401
    const badRes = await loginRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/login`, {
        phone: "9876543210",
        password: "9999",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(badRes.status).toBe(401);

    // 4. Correct PIN returns 200 and clears failure counter
    const okRes = await loginRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/login`, {
        phone: "9876543210",
        password: "1234",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("set-cookie")).toContain(`${CUSTOMER_SESSION_COOKIE_NAME}=`);

    // 5. Rate limit triggers 429 after 8 failed attempts
    for (let i = 0; i < 8; i++) {
      const r = await loginRoute.POST(
        makePost(`/api/public/store/${store.slug}/auth/password/login`, {
          phone: "9876543210",
          password: "0000",
        }),
        { params: Promise.resolve({ slug: store.slug }) },
      );
      expect(r.status).toBe(401);
    }
    const lockedRes = await loginRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/login`, {
        phone: "9876543210",
        password: "1234",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(lockedRes.status).toBe(429);
  });

  it("blocks hijacking OTP-only accounts and lets authenticated customers set/change their PIN", async () => {
    const { store } = await seedStore();
    const otpAcct = await prisma.customerAccount.create({
      data: { phone: "919123456789", fullName: "Existing OTP User" },
    });

    // Unauthenticated signup against OTP-only phone must fail with 409
    const hijackRes = await registerRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/register`, {
        phone: "9123456789",
        password: "4321",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(hijackRes.status).toBe(409);

    // Authenticated user sets initial PIN cleanly
    const rawTok = randomBytes(24).toString("hex");
    await prisma.customerSession.create({
      data: {
        customerAccountId: otpAcct.id,
        tokenHash: createHash("sha256").update(rawTok).digest("hex"),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const cookie = `${CUSTOMER_SESSION_COOKIE_NAME}=${rawTok}`;

    const setRes = await setPasswordRoute.POST(
      makePost(
        `/api/public/store/${store.slug}/auth/password`,
        { newPassword: "4321" },
        cookie,
      ),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(setRes.status).toBe(200);

    // Changing password requires current password
    const noCurrRes = await setPasswordRoute.POST(
      makePost(
        `/api/public/store/${store.slug}/auth/password`,
        { newPassword: "9876" },
        cookie,
      ),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(noCurrRes.status).toBe(400);

    const changeRes = await setPasswordRoute.POST(
      makePost(
        `/api/public/store/${store.slug}/auth/password`,
        { currentPassword: "4321", newPassword: "9876" },
        cookie,
      ),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(changeRes.status).toBe(200);

    const loginRes = await loginRoute.POST(
      makePost(`/api/public/store/${store.slug}/auth/password/login`, {
        phone: "9123456789",
        password: "9876",
      }),
      { params: Promise.resolve({ slug: store.slug }) },
    );
    expect(loginRes.status).toBe(200);
  });
});
