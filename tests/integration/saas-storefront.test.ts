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

describe("SaaS Phase 4 — Public Storefront Resolver, Catalog & Isolation (SAAS-008)", () => {
  beforeAll(async () => {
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
  });

  it("serves tenant-isolated catalog with net available stock, Hinglish search, and loose presets while hiding costs, hidden items, and disabled storefronts", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");

    const { GET: getPublicStore } = await import("@/app/api/public/store/[slug]/route");
    const { GET: getPublicProducts } = await import("@/app/api/public/store/[slug]/products/route");
    const { GET: getPublicProductDetail } = await import(
      "@/app/api/public/store/[slug]/products/[productId]/route"
    );
    const { GET: getPublicManifest } = await import(
      "@/app/store/[slug]/manifest.webmanifest/route"
    );

    // 1. Onboard Shop A (CORE_ONLINE), Shop B (CORE_ONLINE), Shop C (CORE)
    const shopARes = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Ganesh Online Traders",
        storeName: "Ganesh Online Mart",
        storeSlug: "ganesh-online-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Ganesh Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(shopARes.status).toBe(201);
    const shopAJson = await shopARes.json();
    const tokenA = extractSessionCookie(shopARes);

    const shopBRes = await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Laxmi Online Traders",
        storeName: "Laxmi Online Mart",
        storeSlug: "laxmi-online-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Laxmi Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    const tokenB = extractSessionCookie(shopBRes);

    await postOnboard(
      makeJsonReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Core Only Shop",
        storeName: "Core Only Store",
        storeSlug: "core-only-shop",
        planCode: "CORE",
        ownerName: "Core Owner",
        username: "owner",
        password: "Password@123",
      }),
    );

    // Core-plan tenant storefront must fail closed (404)
    expect(
      (
        await getPublicStore(
          new NextRequest("http://localhost:3000/api/public/store/core-only-shop"),
          { params: Promise.resolve({ slug: "core-only-shop" }) },
        )
      ).status,
    ).toBe(404);

    // 2. Seed Shop A catalog: visible packaged, visible loose with onlinePriceOverride, hidden onlineVisible=false, inactive=false
    const catARes = await postCategory(
      makeJsonReq(
        "http://localhost:3000/api/v1/categories",
        "POST",
        { name: "Grains & Pulses" },
        tokenA,
      ),
    );
    const catAId = (await catARes.json()).data.id as string;

    const unitsA = (
      await (
        await getUnits(makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, tokenA))
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcsA = unitsA.find((u) => u.code === "pcs")!;
    const gA = unitsA.find((u) => u.code === "g")!;
    const kgA = unitsA.find((u) => u.code === "kg")!;

    const packProdRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Parle-G Gold 200g",
          brand: "Parle",
          categoryId: catAId,
          sku: "PARLE-200",
          baseUnitId: pcsA.id,
          defaultPurchaseUnitId: pcsA.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsA.id,
          saleToBaseFactor: 1,
          purchasePrice: "16.00",
          mrp: "25.00",
          sellingPrice: "22.00",
          onlineVisible: true,
        },
        tokenA,
        randomUUID(),
      ),
    );
    const packProdId = (await packProdRes.json()).data.id as string;

    await postOpening(
      makeJsonReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: packProdId, unitId: pcsA.id, qty: "15", unitCost: "16.00" },
        tokenA,
        randomUUID(),
      ),
    );
    await prisma.inventoryBalance.update({
      where: { storeId_productId: { storeId: shopAJson.data.store.id, productId: packProdId } },
      data: { reservedQty: "3.000" },
    });

    const looseProdRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Toor Dal Premium",
          searchAliases: "arhar dal, tur dal, yellow dal",
          categoryId: catAId,
          sku: "DAL-TOOR-A",
          baseUnitId: gA.id,
          defaultPurchaseUnitId: kgA.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: kgA.id,
          saleToBaseFactor: 1000,
          purchasePrice: "98.00",
          mrp: "160.00",
          sellingPrice: "140.00",
          onlineVisible: true,
          onlineDescription: "Unpolished farm toor dal",
          onlinePriceOverride: "132.00",
          maxOrderQty: "5",
          isLoose: true,
          measurementType: "MASS",
        },
        tokenA,
        randomUUID(),
      ),
    );
    const looseProdId = (await looseProdRes.json()).data.id as string;

    await postOpening(
      makeJsonReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: looseProdId, unitId: kgA.id, qty: "10", unitCost: "98.00" },
        tokenA,
        randomUUID(),
      ),
    );

    const hiddenProdRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Counter Only Masala",
          categoryId: catAId,
          sku: "HIDDEN-1",
          baseUnitId: pcsA.id,
          defaultPurchaseUnitId: pcsA.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsA.id,
          saleToBaseFactor: 1,
          purchasePrice: "5.00",
          mrp: "10.00",
          sellingPrice: "10.00",
          onlineVisible: false,
        },
        tokenA,
        randomUUID(),
      ),
    );
    const hiddenProdId = (await hiddenProdRes.json()).data.id as string;

    // Seed Shop B product
    const catBId = (
      await (
        await postCategory(
          makeJsonReq("http://localhost:3000/api/v1/categories", "POST", { name: "Dairy B" }, tokenB),
        )
      ).json()
    ).data.id as string;
    const pcsB = (
      (
        await (
          await getUnits(makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, tokenB))
        ).json()
      ).data as Array<{ id: string; code: string }>
    ).find((u) => u.code === "pcs")!;

    const prodBId = (
      await (
        await postProduct(
          makeJsonReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Laxmi Special Paneer",
              categoryId: catBId,
              sku: "LAXMI-PNR",
              baseUnitId: pcsB.id,
              defaultPurchaseUnitId: pcsB.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcsB.id,
              saleToBaseFactor: 1,
              purchasePrice: "60.00",
              mrp: "90.00",
              sellingPrice: "85.00",
              onlineVisible: true,
            },
            tokenB,
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;

    // 3. Overview & catalog checks on Shop A
    const storeRes = await getPublicStore(
      new NextRequest("http://localhost:3000/api/public/store/ganesh-online-mart"),
      { params: Promise.resolve({ slug: "ganesh-online-mart" }) },
    );
    expect(storeRes.status).toBe(200);
    const storeJson = await storeRes.json();
    expect(storeJson.data.store.name).toBe("Ganesh Online Mart");
    expect(storeJson.data.categories).toHaveLength(1);
    expect(storeJson.data.categories[0].productCount).toBe(2);

    const listRes = await getPublicProducts(
      new NextRequest("http://localhost:3000/api/public/store/ganesh-online-mart/products"),
      { params: Promise.resolve({ slug: "ganesh-online-mart" }) },
    );
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    const listJson = JSON.parse(listText);
    const itemIds = (listJson.data.items as Array<{ id: string }>).map((i) => i.id);
    expect(itemIds).toContain(packProdId);
    expect(itemIds).toContain(looseProdId);
    expect(itemIds).not.toContain(hiddenProdId);
    expect(itemIds).not.toContain(prodBId);

    // Zero purchasePrice cost leakage anywhere in JSON
    expect(listText).not.toContain("purchasePrice");
    expect(listText).not.toContain("98.00");

    const packDto = listJson.data.items.find((i: { id: string }) => i.id === packProdId);
    expect(packDto.availableSaleQty).toBe("12.000"); // 15 onHand - 3 reserved
    expect(packDto.stockStatus).toBe("IN_STOCK");

    const looseDto = listJson.data.items.find((i: { id: string }) => i.id === looseProdId);
    expect(looseDto.sellingPrice).toBe("132.00");
    expect(looseDto.hasPriceOverride).toBe(true);
    expect(looseDto.loosePresets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "250 g", price: "33.00", inStock: true }),
        expect.objectContaining({ label: "500 g", price: "66.00", inStock: true }),
        expect.objectContaining({ label: "750 g", price: "99.00", inStock: true }),
        expect.objectContaining({ label: "1 kg", price: "132.00", inStock: true }),
      ]),
    );

    // 4. Hinglish alias search
    const aliasRes = await getPublicProducts(
      new NextRequest(
        "http://localhost:3000/api/public/store/ganesh-online-mart/products?q=arhar",
      ),
      { params: Promise.resolve({ slug: "ganesh-online-mart" }) },
    );
    const aliasJson = await aliasRes.json();
    expect(aliasJson.data.items).toHaveLength(1);
    expect(aliasJson.data.items[0].id).toBe(looseProdId);

    // 5. Cross-tenant product detail & hidden product detail return 404
    expect(
      (
        await getPublicProductDetail(
          new NextRequest(
            `http://localhost:3000/api/public/store/ganesh-online-mart/products/${prodBId}`,
          ),
          { params: Promise.resolve({ slug: "ganesh-online-mart", productId: prodBId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getPublicProductDetail(
          new NextRequest(
            `http://localhost:3000/api/public/store/ganesh-online-mart/products/${hiddenProdId}`,
          ),
          { params: Promise.resolve({ slug: "ganesh-online-mart", productId: hiddenProdId }) },
        )
      ).status,
    ).toBe(404);

    const okDetailRes = await getPublicProductDetail(
      new NextRequest(
        `http://localhost:3000/api/public/store/ganesh-online-mart/products/${looseProdId}`,
      ),
      { params: Promise.resolve({ slug: "ganesh-online-mart", productId: looseProdId }) },
    );
    expect(okDetailRes.status).toBe(200);

    // 6. Per-store manifest route
    const manifestRes = await getPublicManifest(
      new NextRequest("http://localhost:3000/store/ganesh-online-mart/manifest.webmanifest"),
      { params: Promise.resolve({ slug: "ganesh-online-mart" }) },
    );
    expect(manifestRes.status).toBe(200);
    const manifestJson = await manifestRes.json();
    expect(manifestJson.start_url).toBe("/store/ganesh-online-mart");

    // 7. Disabling storefront or suspending tenant immediately returns 404
    await prisma.store.update({
      where: { id: shopAJson.data.store.id },
      data: { storefrontEnabled: false },
    });
    expect(
      (
        await getPublicStore(
          new NextRequest("http://localhost:3000/api/public/store/ganesh-online-mart"),
          { params: Promise.resolve({ slug: "ganesh-online-mart" }) },
        )
      ).status,
    ).toBe(404);
  });
});
