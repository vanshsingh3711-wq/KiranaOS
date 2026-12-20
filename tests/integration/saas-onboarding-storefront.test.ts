import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { resetOnboardingRateLimits } from "@/modules/onboarding/onboarding.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let tempStorageDir: string;

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookieToken?: string,
  idempotencyKey?: string,
): NextRequest {
  const headers = new Headers({
    origin: "http://localhost:3000",
    host: "localhost:3000",
  });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookieToken) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieToken}`);
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);

  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function cleanAllTables() {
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

describe("SaaS Phase 3 — Multi-Tenant Onboarding, Storefront Settings & Assets (SAAS-006, SAAS-007)", () => {
  beforeAll(async () => {
    tempStorageDir = await mkdtemp(path.join(os.tmpdir(), "kirana-phase3-storage-"));
    process.env.STORAGE_LOCAL_DIR = tempStorageDir;
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    resetOnboardingRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
    await rm(tempStorageDir, { recursive: true, force: true });
    delete process.env.STORAGE_LOCAL_DIR;
  });

  it("onboards 3 independent tenants cleanly while preserving single-setup /bootstrap/owner guard and strict isolation", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { POST: postBootstrap } = await import("@/app/api/v1/bootstrap/owner/route");
    const { GET: getEntitlements } = await import("@/app/api/v1/tenant/entitlements/route");
    const { GET: getMe } = await import("@/app/api/v1/auth/me/route");
    const { POST: postCategory, GET: getCategories } = await import(
      "@/app/api/v1/categories/route"
    );

    const resA = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Shop Alpha Kirana",
        storeName: "Alpha Kirana Store",
        storeSlug: "alpha-kirana",
        storeCode: "ALPHA-01",
        planCode: "CORE",
        ownerName: "Owner Alpha",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(resA.status).toBe(201);
    const jsonA = await resA.json();
    const tokenA = extractSessionCookie(resA);
    expect(jsonA.data.tenant.planCode).toBe("CORE");
    expect(jsonA.data.store.slug).toBe("alpha-kirana");
    expect(jsonA.data.entitlements).not.toContain("online_store");

    // Existing /bootstrap/owner must stay blocked once any user exists
    const bootstrapAttempt = await postBootstrap(
      makeJsonReq("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Second Setup",
        storeName: "Second Store",
        ownerName: "Admin",
        username: "admin2",
        password: "Password@123",
      }),
    );
    expect(bootstrapAttempt.status).toBe(409);

    // Duplicate storeSlug blocked with 409
    const dupSlug = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Shop Beta Kirana",
        storeName: "Beta Store",
        storeSlug: "alpha-kirana",
        planCode: "CORE_ONLINE",
        ownerName: "Owner Beta",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(dupSlug.status).toBe(409);

    // Onboard Shop B (CORE_ONLINE) and Shop C (CORE_ONLINE) with same username "owner"
    const resB = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Shop Beta Kirana",
        storeName: "Beta Mart",
        storeSlug: "beta-mart",
        storeCode: "BETA-01",
        planCode: "CORE_ONLINE",
        ownerName: "Owner Beta",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(resB.status).toBe(201);
    const jsonB = await resB.json();
    const tokenB = extractSessionCookie(resB);
    expect(jsonB.data.entitlements).toContain("online_store");

    const resC = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Shop Gamma Kirana",
        storeName: "Gamma Store",
        planCode: "CORE_ONLINE",
        ownerName: "Owner Gamma",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(resC.status).toBe(201);
    const jsonC = await resC.json();
    const tokenC = extractSessionCookie(resC);
    expect(jsonC.data.store.slug).toBe("gamma-store");

    // Verify seeded defaults & isolation across Shop A, Shop B, Shop C
    for (const [token, storeId] of [
      [tokenA, jsonA.data.store.id],
      [tokenB, jsonB.data.store.id],
      [tokenC, jsonC.data.store.id],
    ] as const) {
      expect(await prisma.account.count({ where: { storeId } })).toBe(16);
      expect(await prisma.unitOfMeasure.count({ where: { storeId } })).toBe(9);
      const meRes = await getMe(
        makeJsonReq("http://localhost:3000/api/v1/auth/me", "GET", undefined, token),
      );
      expect(meRes.status).toBe(200);
      expect((await meRes.json()).data.store.id).toBe(storeId);
    }

    const entA = await (
      await getEntitlements(
        makeJsonReq("http://localhost:3000/api/v1/tenant/entitlements", "GET", undefined, tokenA),
      )
    ).json();
    expect(entA.data.features).not.toContain("online_store");

    const entB = await (
      await getEntitlements(
        makeJsonReq("http://localhost:3000/api/v1/tenant/entitlements", "GET", undefined, tokenB),
      )
    ).json();
    expect(entB.data.features).toContain("online_store");

    // Data created inside Shop B is invisible to Shop A and Shop C
    await postCategory(
      makeJsonReq(
        "http://localhost:3000/api/v1/categories",
        "POST",
        { name: "Beta Exclusive Staples" },
        tokenB,
      ),
    );
    const catsA = await (
      await getCategories(
        makeJsonReq("http://localhost:3000/api/v1/categories", "GET", undefined, tokenA),
      )
    ).json();
    const catsC = await (
      await getCategories(
        makeJsonReq("http://localhost:3000/api/v1/categories", "GET", undefined, tokenC),
      )
    ).json();
    expect(catsA.data).toHaveLength(0);
    expect(catsC.data).toHaveLength(0);
  });

  it("enforces online_store entitlement gate, updates storefront settings, isolates uploads, and persists product online visibility", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { GET: getSfSettings, PATCH: patchSfSettings } = await import(
      "@/app/api/v1/storefront-settings/route"
    );
    const { POST: postUpload } = await import("@/app/api/v1/uploads/store-asset/route");
    const { GET: getPublicAsset } = await import("@/app/api/public/assets/[...key]/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { PATCH: patchProduct } = await import("@/app/api/v1/products/[id]/route");

    const coreRes = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Core Plan Kirana",
        storeName: "Core Store",
        storeSlug: "core-store",
        planCode: "CORE",
        ownerName: "Core Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    const coreToken = extractSessionCookie(coreRes);

    const onlineRes = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Online Plan Kirana",
        storeName: "Online Store",
        storeSlug: "online-store-shop",
        planCode: "CORE_ONLINE",
        ownerName: "Online Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    const onlineJson = await onlineRes.json();
    const onlineToken = extractSessionCookie(onlineRes);

    const online2Res = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Other Online Kirana",
        storeName: "Other Online Store",
        storeSlug: "other-online-shop",
        planCode: "CORE_ONLINE",
        ownerName: "Other Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    const online2Token = extractSessionCookie(online2Res);

    // 1. CORE plan cannot read or mutate storefront settings
    const blockedGet = await getSfSettings(
      makeJsonReq("http://localhost:3000/api/v1/storefront-settings", "GET", undefined, coreToken),
    );
    expect(blockedGet.status).toBe(403);

    const blockedPatch = await patchSfSettings(
      makeJsonReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "core-store",
          storefrontEnabled: true,
          onlineOrderingEnabled: true,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "0",
          deliveryFee: "0",
          estimatedPrepMins: 30,
        },
        coreToken,
      ),
    );
    expect(blockedPatch.status).toBe(403);

    // 2. Upload branding asset via multipart/form-data
    const badForm = new FormData();
    badForm.append(
      "file",
      new File(['<svg><script>alert(1)</script></svg>'], "evil.png", { type: "image/png" }),
    );
    badForm.append("category", "branding");
    const badUploadRes = await postUpload(
      new NextRequest("http://localhost:3000/api/v1/uploads/store-asset", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          host: "localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${onlineToken}`,
        },
        body: badForm,
      }),
    );
    expect(badUploadRes.status).toBe(400);

    const okForm = new FormData();
    okForm.append("file", new File([VALID_PNG], "logo.png", { type: "image/png" }));
    okForm.append("category", "branding");
    const uploadRes = await postUpload(
      new NextRequest("http://localhost:3000/api/v1/uploads/store-asset", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          host: "localhost:3000",
          cookie: `${SESSION_COOKIE_NAME}=${onlineToken}`,
        },
        body: okForm,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = await uploadRes.json();
    expect(uploadJson.data.storageKey).toContain(
      `tenants/${onlineJson.data.tenant.id}/stores/${onlineJson.data.store.id}/branding/`,
    );

    const assetKeySegments = (uploadJson.data.storageKey as string).split("/");
    const assetFetchRes = await getPublicAsset(
      new NextRequest(`http://localhost:3000${uploadJson.data.url}`, { method: "GET" }),
      { params: Promise.resolve({ key: assetKeySegments }) },
    );
    expect(assetFetchRes.status).toBe(200);
    expect(assetFetchRes.headers.get("content-type")).toBe("image/png");

    // Public asset route must reject private storage categories (receipts) and path traversal
    const privateAssetAttempt = await getPublicAsset(
      new NextRequest("http://localhost:3000/api/public/assets/bad", { method: "GET" }),
      {
        params: Promise.resolve({
          key: [
            "tenants",
            onlineJson.data.tenant.id,
            "stores",
            onlineJson.data.store.id,
            "receipts",
            "secret.png",
          ],
        }),
      },
    );
    expect(privateAssetAttempt.status).toBe(403);

    // 3. Configure storefront settings for CORE_ONLINE store
    const patchSfRes = await patchSfSettings(
      makeJsonReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "desai-online-mart",
          storefrontEnabled: true,
          onlineOrderingEnabled: true,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "199.00",
          deliveryFee: "25.00",
          freeDeliveryAbove: "499.00",
          serviceablePincodes: "411001, 411004, 411001",
          estimatedPrepMins: 20,
          openingHoursJson: { open: "07:00", close: "22:00", note: "Open daily" },
          logoUrl: uploadJson.data.url,
          description: "Fresh groceries delivered within 20 minutes",
          themeAccentColor: "#16B8A6",
        },
        onlineToken,
      ),
    );
    expect(patchSfRes.status).toBe(200);
    const patchedSf = (await patchSfRes.json()).data;
    expect(patchedSf.slug).toBe("desai-online-mart");
    expect(patchedSf.minOrderAmount).toBe("199.00");
    expect(patchedSf.deliveryFee).toBe("25.00");
    expect(patchedSf.freeDeliveryAbove).toBe("499.00");
    expect(patchedSf.serviceablePincodes).toEqual(["411001", "411004"]);

    // Shop 3 cannot steal Shop 2's slug
    const slugStealRes = await patchSfSettings(
      makeJsonReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "desai-online-mart",
          storefrontEnabled: true,
          onlineOrderingEnabled: false,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "0",
          deliveryFee: "0",
          estimatedPrepMins: 30,
        },
        online2Token,
      ),
    );
    expect(slugStealRes.status).toBe(409);

    // 4. Product onlineVisible / onlineDescription / maxOrderQty / onlinePriceOverride persistence
    const catRes = await postCategory(
      makeJsonReq(
        "http://localhost:3000/api/v1/categories",
        "POST",
        { name: "Pulses" },
        onlineToken,
      ),
    );
    const categoryId = (await catRes.json()).data.id as string;
    const units = (
      await (
        await getUnits(makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, onlineToken))
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const kgUnit = units.find((u) => u.code === "kg")!;

    const prodRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Toor Dal Online",
          categoryId,
          sku: "DAL-ONL-1",
          baseUnitId: kgUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: kgUnit.id,
          saleToBaseFactor: 1,
          purchasePrice: "110.00",
          mrp: "160.00",
          sellingPrice: "145.00",
          imageUrl: uploadJson.data.url,
          onlineVisible: true,
          onlineDescription: "Unpolished farm-grade toor dal",
          maxOrderQty: "5",
          onlinePriceOverride: "139.00",
        },
        onlineToken,
        randomUUID(),
      ),
    );
    expect(prodRes.status).toBe(201);
    const prodJson = (await prodRes.json()).data;
    expect(prodJson.onlineVisible).toBe(true);
    expect(prodJson.onlineDescription).toBe("Unpolished farm-grade toor dal");
    expect(prodJson.maxOrderQty).toBe("5.000");
    expect(prodJson.onlinePriceOverride).toBe("139.00");

    const updatedProdRes = await patchProduct(
      makeJsonReq(
        `http://localhost:3000/api/v1/products/${prodJson.id}`,
        "PATCH",
        {
          name: "Toor Dal Online",
          categoryId,
          sku: "DAL-ONL-1",
          baseUnitId: kgUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: kgUnit.id,
          saleToBaseFactor: 1,
          purchasePrice: "110.00",
          mrp: "160.00",
          sellingPrice: "145.00",
          onlineVisible: false,
          onlineDescription: null,
          maxOrderQty: null,
          onlinePriceOverride: null,
        },
        onlineToken,
      ),
      { params: Promise.resolve({ id: prodJson.id }) },
    );
    expect(updatedProdRes.status).toBe(200);
    const updatedProd = (await updatedProdRes.json()).data;
    expect(updatedProd.onlineVisible).toBe(false);
    expect(updatedProd.maxOrderQty).toBeNull();
    expect(updatedProd.onlinePriceOverride).toBeNull();
  });
});
