import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { resetOnboardingRateLimits } from "@/modules/onboarding/onboarding.service";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getGuestCartCookieName,
  resetAllOtpRateLimits,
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

function extractNamedCookie(res: Response, cookieName: string): string {
  const headersObj = res.headers as Headers & { getSetCookie?: () => string[] };
  const setCookies =
    typeof headersObj.getSetCookie === "function"
      ? headersObj.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];

  for (const raw of setCookies) {
    const match = raw.match(new RegExp(`(?:^|,\\s*)${cookieName}=([^;]+)`));
    if (match?.[1]) return match[1];
  }
  return "";
}

function makeReq(
  url: string,
  method: string,
  body?: unknown,
  cookiesMap?: Record<string, string>,
  idempotencyKey?: string,
): NextRequest {
  const headers = new Headers({
    origin: "http://localhost:3000",
    host: "localhost:3000",
  });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookiesMap && Object.keys(cookiesMap).length > 0) {
    const cookieStr = Object.entries(cookiesMap)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    if (cookieStr) headers.set("cookie", cookieStr);
  }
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

describe("SaaS Phase 5 — Customer OTP Auth, Addresses & Server Cart (SAAS-009 & SAAS-010)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    resetOnboardingRateLimits();
    resetAllOtpRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("enforces OTP auth, cookie isolation, Udhaar separation, address IDOR protection, guest-to-customer merge, loose weight pricing, and stock ceilings", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { GET: getMerchantMe } = await import("@/app/api/v1/auth/me/route");
    const { GET: getMerchantProducts, POST: postProduct } = await import(
      "@/app/api/v1/products/route"
    );
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { PATCH: patchStorefrontSettings } = await import(
      "@/app/api/v1/storefront-settings/route"
    );

    const { POST: postOtpRequest } = await import(
      "@/app/api/public/store/[slug]/auth/otp/request/route"
    );
    const { POST: postOtpVerify } = await import(
      "@/app/api/public/store/[slug]/auth/otp/verify/route"
    );
    const { POST: postOtpLogout } = await import(
      "@/app/api/public/store/[slug]/auth/logout/route"
    );
    const { GET: getCustMe, PATCH: patchCustMe } = await import(
      "@/app/api/public/store/[slug]/auth/me/route"
    );
    const { GET: getAddresses, POST: postAddress } = await import(
      "@/app/api/public/store/[slug]/addresses/route"
    );
    const { PATCH: patchAddress, DELETE: deleteAddress } = await import(
      "@/app/api/public/store/[slug]/addresses/[addressId]/route"
    );
    const { GET: getCart, DELETE: deleteCart } = await import(
      "@/app/api/public/store/[slug]/cart/route"
    );
    const { PUT: putCartItem } = await import(
      "@/app/api/public/store/[slug]/cart/items/route"
    );

    // 1. Onboard Shop A & Shop B (CORE_ONLINE)
    const shopARes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Ganesh Online Traders",
        storeName: "Ganesh Online Mart",
        storeSlug: "ganesh-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Ganesh Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(shopARes.status).toBe(201);
    const shopAJson = await shopARes.json();
    const storeAId = shopAJson.data.store.id as string;
    const merchantTokenA = extractNamedCookie(shopARes, SESSION_COOKIE_NAME);

    // Configure Shop A minOrderAmount=200, deliveryFee=25, freeDeliveryAbove=500, serviceablePincodes=['411038']
    const sfSettingsRes = await patchStorefrontSettings(
      makeReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "ganesh-mart",
          storefrontEnabled: true,
          onlineOrderingEnabled: true,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "200.00",
          deliveryFee: "25.00",
          freeDeliveryAbove: "500.00",
          serviceablePincodes: ["411038"],
          estimatedPrepMins: 30,
        },
        { [SESSION_COOKIE_NAME]: merchantTokenA },
      ),
    );
    expect(sfSettingsRes.status).toBe(200);

    const shopBRes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Laxmi Online Traders",
        storeName: "Laxmi Online Mart",
        storeSlug: "laxmi-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Laxmi Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(shopBRes.status).toBe(201);
    const merchantTokenB = extractNamedCookie(shopBRes, SESSION_COOKIE_NAME);

    // 2. Seed Shop A packaged + loose product, and Shop B product
    const catAId = (
      await (
        await postCategory(
          makeReq(
            "http://localhost:3000/api/v1/categories",
            "POST",
            { name: "Staples" },
            { [SESSION_COOKIE_NAME]: merchantTokenA },
          ),
        )
      ).json()
    ).data.id as string;

    const unitsA = (
      await (
        await getUnits(
          makeReq("http://localhost:3000/api/v1/units", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantTokenA,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcsA = unitsA.find((u) => u.code === "pcs")!;
    const gA = unitsA.find((u) => u.code === "g")!;
    const kgA = unitsA.find((u) => u.code === "kg")!;

    const packRes = await postProduct(
      makeReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Parle-G Gold 200g",
          categoryId: catAId,
          sku: "PARLE-200",
          baseUnitId: pcsA.id,
          defaultPurchaseUnitId: pcsA.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsA.id,
          saleToBaseFactor: 1,
          purchasePrice: "16.00",
          mrp: "25.00",
          sellingPrice: "20.00",
          onlineVisible: true,
          maxOrderQty: "4",
        },
        { [SESSION_COOKIE_NAME]: merchantTokenA },
        randomUUID(),
      ),
    );
    expect(packRes.status).toBe(201);
    const packProdId = (await packRes.json()).data.id as string;

    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: packProdId, unitId: pcsA.id, qty: "10", unitCost: "16.00" },
        { [SESSION_COOKIE_NAME]: merchantTokenA },
        randomUUID(),
      ),
    );

    const looseRes = await postProduct(
      makeReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Toor Dal Loose",
          categoryId: catAId,
          sku: "DAL-TOOR",
          baseUnitId: gA.id,
          defaultPurchaseUnitId: kgA.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: kgA.id,
          saleToBaseFactor: 1000,
          purchasePrice: "98.00",
          mrp: "160.00",
          sellingPrice: "140.00",
          onlineVisible: true,
          isLoose: true,
          measurementType: "MASS",
        },
        { [SESSION_COOKIE_NAME]: merchantTokenA },
        randomUUID(),
      ),
    );
    expect(looseRes.status).toBe(201);
    const looseProdId = (await looseRes.json()).data.id as string;

    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: looseProdId, unitId: kgA.id, qty: "5", unitCost: "98.00" },
        { [SESSION_COOKIE_NAME]: merchantTokenA },
        randomUUID(),
      ),
    );

    // Reserve 3 pcs of Parle-G so available = 10 - 3 = 7 (maxOrderQty = 4 still caps first)
    await prisma.inventoryBalance.update({
      where: { storeId_productId: { storeId: storeAId, productId: packProdId } },
      data: { reservedQty: "3.000" },
    });

    // Seed Shop B product
    const catBId = (
      await (
        await postCategory(
          makeReq(
            "http://localhost:3000/api/v1/categories",
            "POST",
            { name: "Beverages" },
            { [SESSION_COOKIE_NAME]: merchantTokenB },
          ),
        )
      ).json()
    ).data.id as string;
    const unitsB = (
      await (
        await getUnits(
          makeReq("http://localhost:3000/api/v1/units", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantTokenB,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcsB = unitsB.find((u) => u.code === "pcs")!;
    const prodBId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Shop B Secret Tea",
              categoryId: catBId,
              sku: "TEA-B",
              baseUnitId: pcsB.id,
              defaultPurchaseUnitId: pcsB.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcsB.id,
              saleToBaseFactor: 1,
              purchasePrice: "80.00",
              mrp: "100.00",
              sellingPrice: "95.00",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchantTokenB },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;

    // 3. Guest Cart flow (loose 0.750 kg @ ₹140/kg = ₹105.00, baseQty = 750.000 + packaged 2 pcs @ ₹20 = ₹40.00)
    const guestCookieName = getGuestCartCookieName(storeAId);

    // Cross-store product must be rejected (404)
    const crossStoreAddRes = await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        { productId: prodBId, unitId: pcsB.id, unitQty: "1" },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(crossStoreAddRes.status).toBe(404);

    // Add loose 0.750 kg Toor Dal as guest
    const addLooseGuestRes = await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        {
          productId: looseProdId,
          unitId: kgA.id,
          unitQty: "0.750",
          // Price spoofing attempt should be ignored by server
          unitPrice: "1.00",
        },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(addLooseGuestRes.status).toBe(200);
    const guestToken = extractNamedCookie(addLooseGuestRes, guestCookieName);
    expect(guestToken.length).toBeGreaterThan(10);

    const looseGuestJson = await addLooseGuestRes.json();
    expect(looseGuestJson.data.items).toHaveLength(1);
    expect(looseGuestJson.data.items[0].lineTotal).toBe("105.00");
    expect(looseGuestJson.data.items[0].baseQty).toBe("750.000");
    expect(looseGuestJson.data.items[0].lineSavings).toBe("15.00"); // 0.75*(160-140)
    expect(looseGuestJson.data.itemsSubtotal).toBe("105.00");
    expect(looseGuestJson.data.meetsMinOrder).toBe(false);
    expect(looseGuestJson.data.minOrderRemaining).toBe("95.00");
    expect(looseGuestJson.data.estimatedDeliveryFee).toBe("25.00");

    // 4. Customer OTP Request, 5-attempt lockout, & Expiry check
    const otpReq1 = await postOtpRequest(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/request", "POST", {
        phone: "9876543210",
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(otpReq1.status).toBe(200);
    const otpReq1Json = await otpReq1.json();
    const challenge1Id = otpReq1Json.data.challengeId as string;
    expect(otpReq1Json.data.devOtpPreview).toMatch(/^\d{6}$/);

    // 5 wrong OTP attempts lock the challenge
    for (let i = 0; i < 5; i++) {
      const badRes = await postOtpVerify(
        makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/verify", "POST", {
          challengeId: challenge1Id,
          phone: "9876543210",
          otp: "000000",
        }),
        { params: Promise.resolve({ slug: "ganesh-mart" }) },
      );
      expect(badRes.status).toBe(400);
    }
    const lockedRes = await postOtpVerify(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/verify", "POST", {
        challengeId: challenge1Id,
        phone: "9876543210",
        otp: otpReq1Json.data.devOtpPreview,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(lockedRes.status).toBe(429);

    // Valid OTP login with guest cart cookie triggers guest -> customer merge
    const otpReq2 = await postOtpRequest(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/request", "POST", {
        phone: "9876543210",
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(otpReq2.status).toBe(200);
    const otpReq2Json = await otpReq2.json();

    const verifyOkRes = await postOtpVerify(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/auth/otp/verify",
        "POST",
        {
          challengeId: otpReq2Json.data.challengeId,
          phone: "9876543210",
          otp: otpReq2Json.data.devOtpPreview,
          fullName: "Priya Online",
        },
        { [guestCookieName]: guestToken },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(verifyOkRes.status).toBe(200);
    const custTokenA = extractNamedCookie(verifyOkRes, CUSTOMER_SESSION_COOKIE_NAME);
    expect(custTokenA.length).toBeGreaterThan(20);

    // Verify zero auto-linking to merchant Udhaar ledger
    expect(await prisma.customer.count()).toBe(0);
    expect(await prisma.customerStoreLink.count()).toBe(0);

    // Verify guest cart was merged into authenticated customer cart
    const custCartRes = await getCart(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/cart", "GET", undefined, {
        [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(custCartRes.status).toBe(200);
    const custCartJson = await custCartRes.json();
    expect(custCartJson.data.items).toHaveLength(1);
    expect(custCartJson.data.items[0].productId).toBe(looseProdId);
    expect(custCartJson.data.items[0].unitQty).toBe("0.750");

    // 5. Enforce Cookie Boundary Isolation (Merchant vs Customer)
    expect(
      (
        await getMerchantMe(
          makeReq("http://localhost:3000/api/v1/auth/me", "GET", undefined, {
            [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
          }),
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await getMerchantProducts(
          makeReq("http://localhost:3000/api/v1/products", "GET", undefined, {
            [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
          }),
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await getAddresses(
          makeReq("http://localhost:3000/api/public/store/ganesh-mart/addresses", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantTokenA,
          }),
          { params: Promise.resolve({ slug: "ganesh-mart" }) },
        )
      ).status,
    ).toBe(401);

    // 6. Customer Profile & Address CRUD + Cross-Customer IDOR Isolation
    const meRes = await getCustMe(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/me", "GET", undefined, {
        [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(meRes.status).toBe(200);
    expect((await meRes.json()).data.customerAccount.fullName).toBe("Priya Online");

    await patchCustMe(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/auth/me",
        "PATCH",
        { fullName: "Priya Deshmukh", email: "priya@example.com" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );

    const addr1Res = await postAddress(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/addresses",
        "POST",
        {
          label: "Home",
          recipientName: "Priya Deshmukh",
          phone: "9876543210",
          line1: "Flat 302, Sai Krupa",
          city: "Pune",
          pincode: "411038",
          isDefault: true,
        },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(addr1Res.status).toBe(201);
    const addr1Id = (await addr1Res.json()).data.id as string;

    const addr2Res = await postAddress(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/addresses",
        "POST",
        {
          label: "Office",
          recipientName: "Priya Deshmukh",
          phone: "9876543210",
          line1: "Baner Road",
          city: "Pune",
          pincode: "411045",
          isDefault: false,
        },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(addr2Res.status).toBe(201);

    const addrList = (
      await (
        await getAddresses(
          makeReq("http://localhost:3000/api/public/store/ganesh-mart/addresses", "GET", undefined, {
            [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
          }),
          { params: Promise.resolve({ slug: "ganesh-mart" }) },
        )
      ).json()
    ).data.items as Array<{ id: string; pincode: string; isServiceable: boolean; isDefault: boolean }>;
    expect(addrList).toHaveLength(2);
    expect(addrList.find((a) => a.pincode === "411038")?.isServiceable).toBe(true);
    expect(addrList.find((a) => a.pincode === "411045")?.isServiceable).toBe(false);

    // Second customer must NOT see/edit/delete Customer A's address (404 IDOR check)
    const cust2Otp = await (
      await postOtpRequest(
        makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/request", "POST", {
          phone: "9111222333",
        }),
        { params: Promise.resolve({ slug: "ganesh-mart" }) },
      )
    ).json();
    const cust2Verify = await postOtpVerify(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/verify", "POST", {
        challengeId: cust2Otp.data.challengeId,
        phone: "9111222333",
        otp: cust2Otp.data.devOtpPreview,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    const custToken2 = extractNamedCookie(cust2Verify, CUSTOMER_SESSION_COOKIE_NAME);

    const idorPatch = await patchAddress(
      makeReq(
        `http://localhost:3000/api/public/store/ganesh-mart/addresses/${addr1Id}`,
        "PATCH",
        {
          label: "Hacked",
          recipientName: "Attacker",
          phone: "9111222333",
          line1: "Other",
          city: "Pune",
          pincode: "411038",
          isDefault: true,
        },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custToken2 },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart", addressId: addr1Id }) },
    );
    expect(idorPatch.status).toBe(404);

    const idorDelete = await deleteAddress(
      makeReq(
        `http://localhost:3000/api/public/store/ganesh-mart/addresses/${addr1Id}`,
        "DELETE",
        undefined,
        { [CUSTOMER_SESSION_COOKIE_NAME]: custToken2 },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart", addressId: addr1Id }) },
    );
    expect(idorDelete.status).toBe(404);

    // 7. Cart maxOrderQty & Stock Ceiling Enforcement + Free Delivery Threshold + Clear Cart
    const exceedMaxRes = await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        { productId: packProdId, unitId: pcsA.id, unitQty: "5" }, // maxOrderQty = 4
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(exceedMaxRes.status).toBe(422);

    // Exceeds available loose stock (available = 5 kg)
    const exceedStockRes = await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        { productId: looseProdId, unitId: kgA.id, unitQty: "6" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(exceedStockRes.status).toBe(422);

    // Add valid packaged 4 pcs + loose 3.5 kg -> subtotal = 80 + 490 = 570 >= 500 -> free delivery!
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        { productId: packProdId, unitId: pcsA.id, unitQty: "4" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    const updatedLoose = await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/ganesh-mart/cart/items",
        "PUT",
        { productId: looseProdId, unitId: kgA.id, unitQty: "3.5" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA },
      ),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(updatedLoose.status).toBe(200);
    const updatedJson = await updatedLoose.json();
    expect(updatedJson.data.itemsSubtotal).toBe("570.00");
    expect(updatedJson.data.meetsMinOrder).toBe(true);
    expect(updatedJson.data.estimatedDeliveryFee).toBe("0.00");
    expect(updatedJson.data.estimatedTotalWithDelivery).toBe("570.00");

    // Clear cart & sign out
    const clearRes = await deleteCart(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/cart", "DELETE", undefined, {
        [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(clearRes.status).toBe(200);
    expect((await clearRes.json()).data.itemCount).toBe(0);

    const logoutRes = await postOtpLogout(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/logout", "POST", undefined, {
        [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
      }),
    );
    expect(logoutRes.status).toBe(200);

    // Revoked session token can no longer access addresses
    const postLogoutAddr = await getAddresses(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/addresses", "GET", undefined, {
        [CUSTOMER_SESSION_COOKIE_NAME]: custTokenA,
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(postLogoutAddr.status).toBe(401);

    // 8. OTP Rate Limiting check (6th request triggers 429)
    resetAllOtpRateLimits();
    for (let i = 0; i < 5; i++) {
      const ok = await postOtpRequest(
        makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/request", "POST", {
          phone: "9998887776",
        }),
        { params: Promise.resolve({ slug: "ganesh-mart" }) },
      );
      expect(ok.status).toBe(200);
    }
    const throttled = await postOtpRequest(
      makeReq("http://localhost:3000/api/public/store/ganesh-mart/auth/otp/request", "POST", {
        phone: "9998887776",
      }),
      { params: Promise.resolve({ slug: "ganesh-mart" }) },
    );
    expect(throttled.status).toBe(429);
  }, 45000);
});
