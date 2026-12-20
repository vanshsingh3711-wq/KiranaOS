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
  resetAllOtpRateLimits,
} from "@/modules/online-store/customer-auth.service";
import { sweepExpiredReservations } from "@/modules/online-store/reservation.service";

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

describe("SaaS Phase 6 — Checkout, Reservations, Concurrency & Expiry (SAAS-011)", () => {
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

  it("handles validation gates, idempotency, delivery/pickup fees, concurrent overselling prevention, POS reservation locks, and expiry cleanup", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { PATCH: patchStorefrontSettings } = await import(
      "@/app/api/v1/storefront-settings/route"
    );
    const { POST: postSale } = await import("@/app/api/v1/sales/route");

    const { POST: postOtpRequest } = await import(
      "@/app/api/public/store/[slug]/auth/otp/request/route"
    );
    const { POST: postOtpVerify } = await import(
      "@/app/api/public/store/[slug]/auth/otp/verify/route"
    );
    const { POST: postAddress } = await import(
      "@/app/api/public/store/[slug]/addresses/route"
    );
    const { PUT: putCartItem } = await import(
      "@/app/api/public/store/[slug]/cart/items/route"
    );
    const { POST: postCheckout } = await import(
      "@/app/api/public/store/[slug]/checkout/route"
    );

    // 1. Onboard Shop A
    const onboardRes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Shree Mart",
        storeName: "Shree Fresh Kirana",
        storeSlug: "shree-fresh",
        planCode: "CORE_ONLINE",
        ownerName: "Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(onboardRes.status).toBe(201);
    const storeId = (await onboardRes.json()).data.store.id as string;
    const merchantToken = extractNamedCookie(onboardRes, SESSION_COOKIE_NAME);

    // Configure minOrder=100, deliveryFee=25, freeDeliveryAbove=300, serviceable=['411038']
    await patchStorefrontSettings(
      makeReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "shree-fresh",
          storefrontEnabled: true,
          onlineOrderingEnabled: true,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "100.00",
          deliveryFee: "25.00",
          freeDeliveryAbove: "300.00",
          serviceablePincodes: ["411038"],
          estimatedPrepMins: 25,
        },
        { [SESSION_COOKIE_NAME]: merchantToken },
      ),
    );

    const catId = (
      await (
        await postCategory(
          makeReq(
            "http://localhost:3000/api/v1/categories",
            "POST",
            { name: "Daily Needs" },
            { [SESSION_COOKIE_NAME]: merchantToken },
          ),
        )
      ).json()
    ).data.id as string;

    const units = (
      await (
        await getUnits(
          makeReq("http://localhost:3000/api/v1/units", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantToken,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcs = units.find((u) => u.code === "pcs")!;
    const g = units.find((u) => u.code === "g")!;
    const kg = units.find((u) => u.code === "kg")!;

    // Product A: Tea pack ₹120, stock = 3 pcs
    const teaId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Tata Tea Gold 250g",
              categoryId: catId,
              sku: "TEA-250",
              baseUnitId: pcs.id,
              defaultPurchaseUnitId: pcs.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcs.id,
              saleToBaseFactor: 1,
              purchasePrice: "95.00",
              mrp: "135.00",
              sellingPrice: "120.00",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchantToken },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;

    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: teaId, unitId: pcs.id, qty: "3", unitCost: "95.00" },
        { [SESSION_COOKIE_NAME]: merchantToken },
        randomUUID(),
      ),
    );

    // Product B: Biscuits ₹20, stock = 5 pcs
    const biscuitId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Monaco Biscuit",
              categoryId: catId,
              sku: "MONACO-1",
              baseUnitId: pcs.id,
              defaultPurchaseUnitId: pcs.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcs.id,
              saleToBaseFactor: 1,
              purchasePrice: "15.00",
              mrp: "20.00",
              sellingPrice: "20.00",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchantToken },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;

    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: biscuitId, unitId: pcs.id, qty: "5", unitCost: "15.00" },
        { [SESSION_COOKIE_NAME]: merchantToken },
        randomUUID(),
      ),
    );

    // Product C: Loose Dal ₹140/kg, stock = 1 kg (for loose + concurrency race)
    const dalId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Toor Dal Loose",
              categoryId: catId,
              sku: "DAL-L",
              baseUnitId: g.id,
              defaultPurchaseUnitId: kg.id,
              purchaseToBaseFactor: 1000,
              defaultSaleUnitId: kg.id,
              saleToBaseFactor: 1000,
              purchasePrice: "98.00",
              mrp: "160.00",
              sellingPrice: "140.00",
              onlineVisible: true,
              isLoose: true,
              measurementType: "MASS",
            },
            { [SESSION_COOKIE_NAME]: merchantToken },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;

    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: dalId, unitId: kg.id, qty: "1", unitCost: "98.00" },
        { [SESSION_COOKIE_NAME]: merchantToken },
        randomUUID(),
      ),
    );

    // Helper to sign in a customer via OTP
    async function loginCustomer(phone: string) {
      const otpJson = await (
        await postOtpRequest(
          makeReq("http://localhost:3000/api/public/store/shree-fresh/auth/otp/request", "POST", {
            phone,
          }),
          { params: Promise.resolve({ slug: "shree-fresh" }) },
        )
      ).json();
      const verifyRes = await postOtpVerify(
        makeReq("http://localhost:3000/api/public/store/shree-fresh/auth/otp/verify", "POST", {
          challengeId: otpJson.data.challengeId,
          phone,
          otp: otpJson.data.devOtpPreview,
        }),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      );
      return extractNamedCookie(verifyRes, CUSTOMER_SESSION_COOKIE_NAME);
    }

    const cust1Token = await loginCustomer("9876543210");
    const cust2Token = await loginCustomer("9123456789");

    const goodAddrId = (
      await (
        await postAddress(
          makeReq(
            "http://localhost:3000/api/public/store/shree-fresh/addresses",
            "POST",
            {
              label: "Home",
              recipientName: "Asha",
              phone: "9876543210",
              line1: "Lane 1",
              city: "Pune",
              pincode: "411038",
              isDefault: true,
            },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
          ),
          { params: Promise.resolve({ slug: "shree-fresh" }) },
        )
      ).json()
    ).data.id as string;

    const badPinAddrId = (
      await (
        await postAddress(
          makeReq(
            "http://localhost:3000/api/public/store/shree-fresh/addresses",
            "POST",
            {
              label: "Out",
              recipientName: "Asha",
              phone: "9876543210",
              line1: "Hinjewadi",
              city: "Pune",
              pincode: "411057",
              isDefault: false,
            },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
          ),
          { params: Promise.resolve({ slug: "shree-fresh" }) },
        )
      ).json()
    ).data.id as string;

    // 2. Min order validation (₹20 < ₹100 -> 400 MIN_ORDER_NOT_MET)
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/cart/items",
        "PUT",
        { productId: biscuitId, unitId: pcs.id, unitQty: "1" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );

    const minOrderRes = await postCheckout(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/checkout",
        "POST",
        { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        randomUUID(),
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );
    expect(minOrderRes.status).toBe(400);
    expect((await minOrderRes.json()).error.code).toBe("MIN_ORDER_NOT_MET");

    // Put 1 Tea pack (₹120 >= ₹100) + 1 Biscuit (total ₹140 < ₹300 free delivery above)
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/cart/items",
        "PUT",
        { productId: teaId, unitId: pcs.id, unitQty: "1" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );

    // Unserviceable pincode blocked
    const badPinRes = await postCheckout(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/checkout",
        "POST",
        { fulfillmentType: "DELIVERY", addressId: badPinAddrId, paymentMethod: "COD" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        randomUUID(),
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );
    expect(badPinRes.status).toBe(400);
    expect((await badPinRes.json()).error.code).toBe("PINCODE_NOT_SERVICEABLE");

    // Valid Delivery Checkout with Idempotency Replay & Conflict check
    const chkKey = randomUUID();
    const deliveryRes = await postCheckout(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/checkout",
        "POST",
        {
          fulfillmentType: "DELIVERY",
          addressId: goodAddrId,
          paymentMethod: "COD",
          notes: "Call outside gate",
        },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        chkKey,
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );
    expect(deliveryRes.status).toBe(201);
    const order1 = (await deliveryRes.json()).data;
    expect(order1.orderNumber).toMatch(/^ONL-FY\d{2}-\d{2}-000001$/);
    expect(order1.orderStatus).toBe("PENDING");
    expect(order1.paymentStatus).toBe("UNPAID");
    expect(order1.subtotalGross).toBe("140.00");
    expect(order1.deliveryFee).toBe("25.00");
    expect(order1.grandTotal).toBe("165.00");

    // Replay same idempotency key -> exact same order returned, stock NOT reserved twice
    const replayRes = await postCheckout(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/checkout",
        "POST",
        {
          fulfillmentType: "DELIVERY",
          addressId: goodAddrId,
          paymentMethod: "COD",
          notes: "Call outside gate",
        },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        chkKey,
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );
    expect(replayRes.status).toBe(201);
    const replayJson = await replayRes.json();
    expect(replayJson.data.id).toBe(order1.id);
    expect(replayRes.headers.get("x-idempotent-replay")).toBe("true");

    // Different payload on same key -> 409 conflict
    const diffPayloadRes = await postCheckout(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/checkout",
        "POST",
        { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        chkKey,
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );
    expect(diffPayloadRes.status).toBe(409);

    // Verify InventoryBalance.onHandQty untouched while reservedQty incremented once!
    const teaBalAfter1 = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId, productId: teaId } },
    });
    expect(teaBalAfter1.onHandQty.toFixed(3)).toBe("3.000");
    expect(teaBalAfter1.reservedQty.toFixed(3)).toBe("1.000");

    // 3. Two simultaneous online checkouts racing for the LAST 2 pcs of Tea (only 2 left unreserved: 3 - 1 = 2)!
    await Promise.all([
      putCartItem(
        makeReq(
          "http://localhost:3000/api/public/store/shree-fresh/cart/items",
          "PUT",
          { productId: teaId, unitId: pcs.id, unitQty: "2" },
          { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
        ),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      ),
      putCartItem(
        makeReq(
          "http://localhost:3000/api/public/store/shree-fresh/cart/items",
          "PUT",
          { productId: teaId, unitId: pcs.id, unitQty: "2" },
          { [CUSTOMER_SESSION_COOKIE_NAME]: cust2Token },
        ),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      ),
    ]);

    const [raceA, raceB] = await Promise.all([
      postCheckout(
        makeReq(
          "http://localhost:3000/api/public/store/shree-fresh/checkout",
          "POST",
          { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
          { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
          randomUUID(),
        ),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      ),
      postCheckout(
        makeReq(
          "http://localhost:3000/api/public/store/shree-fresh/checkout",
          "POST",
          { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
          { [CUSTOMER_SESSION_COOKIE_NAME]: cust2Token },
          randomUUID(),
        ),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      ),
    ]);

    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([201, 422]);
    const winnerRes = raceA.status === 201 ? raceA : raceB;
    const winnerOrder = (await winnerRes.json()).data;
    expect(winnerOrder.deliveryFee).toBe("0.00"); // PICKUP fee is always 0

    const teaBalAfterRace = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId, productId: teaId } },
    });
    expect(teaBalAfterRace.onHandQty.toFixed(3)).toBe("3.000");
    expect(teaBalAfterRace.reservedQty.toFixed(3)).toBe("3.000");

    // Counter POS attempt to sell Tea now MUST fail because all 3 pcs are reserved for online orders!
    const posBlockedRes = await postSale(
      makeReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          items: [{ productId: teaId, unitId: pcs.id, unitQty: 1, lineDiscountAmount: 0 }],
          payments: [{ paymentMethod: "UPI", amount: 120 }],
          creditAmount: 0,
        },
        { [SESSION_COOKIE_NAME]: merchantToken },
        randomUUID(),
      ),
    );
    expect(posBlockedRes.status).toBe(422);
    expect((await posBlockedRes.json()).error.code).toBe("INSUFFICIENT_STOCK");

    // 4. Online Checkout vs Concurrent Counter POS Sale for last 1 kg of Toor Dal Loose!
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/shree-fresh/cart/items",
        "PUT",
        { productId: dalId, unitId: kg.id, unitQty: "1.000" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
      ),
      { params: Promise.resolve({ slug: "shree-fresh" }) },
    );

    const [dalOnlineRes, dalPosRes] = await Promise.all([
      postCheckout(
        makeReq(
          "http://localhost:3000/api/public/store/shree-fresh/checkout",
          "POST",
          { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
          { [CUSTOMER_SESSION_COOKIE_NAME]: cust1Token },
          randomUUID(),
        ),
        { params: Promise.resolve({ slug: "shree-fresh" }) },
      ),
      postSale(
        makeReq(
          "http://localhost:3000/api/v1/sales",
          "POST",
          {
            action: "COMPLETE",
            items: [{ productId: dalId, unitId: kg.id, unitQty: 1, lineDiscountAmount: 0 }],
            payments: [{ paymentMethod: "UPI", amount: 140 }],
            creditAmount: 0,
          },
          { [SESSION_COOKIE_NAME]: merchantToken },
          randomUUID(),
        ),
      ),
    ]);

    const dalStatuses = [dalOnlineRes.status, dalPosRes.status].sort((a, b) => a - b);
    expect(dalStatuses).toEqual([201, 422]);

    const dalBalAfter = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId, productId: dalId } },
    });
    // Regardless of which won the row lock, sold_out + reserved NEVER exceeds initial 1000g:
    // onHand - reserved >= 0!
    expect(Number(dalBalAfter.onHandQty) - Number(dalBalAfter.reservedQty)).toBe(0);

    // 5. Reservation Expiry Sweeper restores reserved stock cleanly
    // Expire winnerOrder (2 pcs of Tea) and run sweepExpiredReservations
    await prisma.inventoryReservation.updateMany({
      where: { orderId: winnerOrder.id },
      data: { expiresAt: new Date(Date.now() - 60 * 1000) },
    });

    const sweepRes = await sweepExpiredReservations();
    expect(sweepRes.expiredOrders).toBe(1);
    expect(sweepRes.releasedReservations).toBe(1);

    const expiredOrder = await prisma.onlineOrder.findUniqueOrThrow({
      where: { id: winnerOrder.id },
    });
    expect(expiredOrder.orderStatus).toBe("CANCELLED");
    expect(expiredOrder.rejectionOrCancelReason).toBe("RESERVATION_EXPIRED");

    const teaBalAfterExpire = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId, productId: teaId } },
    });
    expect(teaBalAfterExpire.onHandQty.toFixed(3)).toBe("3.000");
    expect(teaBalAfterExpire.reservedQty.toFixed(3)).toBe("1.000"); // Only order1's 1 pc remains reserved

    // Counter POS can now immediately sell the released 2 pcs of Tea!
    const posAfterExpireRes = await postSale(
      makeReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          items: [{ productId: teaId, unitId: pcs.id, unitQty: 2, lineDiscountAmount: 0 }],
          payments: [{ paymentMethod: "UPI", amount: 240 }],
          creditAmount: 0,
        },
        { [SESSION_COOKIE_NAME]: merchantToken },
        randomUUID(),
      ),
    );
    expect(posAfterExpireRes.status).toBe(201);
  }, 45000);
});
