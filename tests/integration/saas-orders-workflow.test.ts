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

describe("SaaS Phase 7 — Merchant Order Queue, Weight/Substitution Approval, Cancel & Reorder (SAAS-012 & SAAS-013)", () => {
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

  it("enforces entitlements, cross-tenant isolation, reject release, weight-increase customer approval gate, pre-dispatch cancel, and reorder", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");

    const { GET: getMerchantOrders } = await import("@/app/api/v1/online-orders/route");
    const { GET: getMerchantOrderDetail } = await import(
      "@/app/api/v1/online-orders/[id]/route"
    );
    const { POST: postAccept } = await import("@/app/api/v1/online-orders/[id]/accept/route");
    const { POST: postReject } = await import("@/app/api/v1/online-orders/[id]/reject/route");
    const { PATCH: patchPrepare } = await import(
      "@/app/api/v1/online-orders/[id]/prepare/route"
    );
    const { POST: postReadyPickup } = await import(
      "@/app/api/v1/online-orders/[id]/ready-pickup/route"
    );
    const { POST: postDispatch } = await import(
      "@/app/api/v1/online-orders/[id]/dispatch/route"
    );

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
    const { GET: getCustomerOrders } = await import(
      "@/app/api/public/store/[slug]/orders/route"
    );
    const { POST: postCustomerCancel } = await import(
      "@/app/api/public/store/[slug]/orders/[orderId]/cancel/route"
    );
    const { POST: postApproveAdj } = await import(
      "@/app/api/public/store/[slug]/orders/[orderId]/approve-adjustment/route"
    );
    const { POST: postReorder } = await import(
      "@/app/api/public/store/[slug]/orders/[orderId]/reorder/route"
    );

    // 1. Onboard Shop A (CORE_ONLINE), Shop B (CORE_ONLINE), Shop C (CORE)
    const shopARes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Kaveri Mart",
        storeName: "Kaveri Supermart",
        storeSlug: "kaveri-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Owner A",
        username: "owner",
        password: "Password@123",
      }),
    );
    const storeAId = (await shopARes.json()).data.store.id as string;
    const merchantA = extractNamedCookie(shopARes, SESSION_COOKIE_NAME);

    const shopBRes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Other Mart",
        storeName: "Other Supermart",
        storeSlug: "other-mart",
        planCode: "CORE_ONLINE",
        ownerName: "Owner B",
        username: "owner",
        password: "Password@123",
      }),
    );
    const merchantB = extractNamedCookie(shopBRes, SESSION_COOKIE_NAME);

    const shopCRes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Core Only",
        storeName: "Core Shop",
        storeSlug: "core-shop-x",
        planCode: "CORE",
        ownerName: "Owner C",
        username: "owner",
        password: "Password@123",
      }),
    );
    const merchantCore = extractNamedCookie(shopCRes, SESSION_COOKIE_NAME);

    // Core tenant cannot hit /api/v1/online-orders (403 entitlement missing)
    const coreQueueRes = await getMerchantOrders(
      makeReq("http://localhost:3000/api/v1/online-orders", "GET", undefined, {
        [SESSION_COOKIE_NAME]: merchantCore,
      }),
    );
    expect(coreQueueRes.status).toBe(403);

    // 2. Seed Shop A catalog: Toor Dal Loose (₹140/kg), Parle-G (₹20/pcs), Sugar Pack (₹45/pcs)
    const catId = (
      await (
        await postCategory(
          makeReq(
            "http://localhost:3000/api/v1/categories",
            "POST",
            { name: "Groceries" },
            { [SESSION_COOKIE_NAME]: merchantA },
          ),
        )
      ).json()
    ).data.id as string;

    const units = (
      await (
        await getUnits(
          makeReq("http://localhost:3000/api/v1/units", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantA,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcs = units.find((u) => u.code === "pcs")!;
    const g = units.find((u) => u.code === "g")!;
    const kg = units.find((u) => u.code === "kg")!;

    const dalId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Toor Dal Loose",
              categoryId: catId,
              sku: "DAL-01",
              baseUnitId: g.id,
              defaultPurchaseUnitId: kg.id,
              purchaseToBaseFactor: 1000,
              defaultSaleUnitId: kg.id,
              saleToBaseFactor: 1000,
              purchasePrice: "100.00",
              mrp: "160.00",
              sellingPrice: "140.00",
              onlineVisible: true,
              isLoose: true,
              measurementType: "MASS",
            },
            { [SESSION_COOKIE_NAME]: merchantA },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;
    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: dalId, unitId: kg.id, qty: "10", unitCost: "100.00" },
        { [SESSION_COOKIE_NAME]: merchantA },
        randomUUID(),
      ),
    );

    const parleId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Parle-G 200g",
              categoryId: catId,
              sku: "PARLE-1",
              baseUnitId: pcs.id,
              defaultPurchaseUnitId: pcs.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcs.id,
              saleToBaseFactor: 1,
              purchasePrice: "15.00",
              mrp: "25.00",
              sellingPrice: "20.00",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchantA },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;
    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: parleId, unitId: pcs.id, qty: "10", unitCost: "15.00" },
        { [SESSION_COOKIE_NAME]: merchantA },
        randomUUID(),
      ),
    );

    const sugarId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Refined Sugar 1kg",
              categoryId: catId,
              sku: "SUGAR-1",
              baseUnitId: pcs.id,
              defaultPurchaseUnitId: pcs.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcs.id,
              saleToBaseFactor: 1,
              purchasePrice: "38.00",
              mrp: "50.00",
              sellingPrice: "45.00",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchantA },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;
    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: sugarId, unitId: pcs.id, qty: "10", unitCost: "38.00" },
        { [SESSION_COOKIE_NAME]: merchantA },
        randomUUID(),
      ),
    );

    // 3. Sign in Customer 1 & Customer 2 via OTP
    async function loginCust(phone: string) {
      const reqJson = await (
        await postOtpRequest(
          makeReq("http://localhost:3000/api/public/store/kaveri-mart/auth/otp/request", "POST", {
            phone,
          }),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json();
      const verRes = await postOtpVerify(
        makeReq("http://localhost:3000/api/public/store/kaveri-mart/auth/otp/verify", "POST", {
          challengeId: reqJson.data.challengeId,
          phone,
          otp: reqJson.data.devOtpPreview,
        }),
        { params: Promise.resolve({ slug: "kaveri-mart" }) },
      );
      return extractNamedCookie(verRes, CUSTOMER_SESSION_COOKIE_NAME);
    }

    const cust1 = await loginCust("9876543210");
    const cust2 = await loginCust("9111222333");

    const addr1Id = (
      await (
        await postAddress(
          makeReq(
            "http://localhost:3000/api/public/store/kaveri-mart/addresses",
            "POST",
            {
              label: "Home",
              recipientName: "Meera",
              phone: "9876543210",
              line1: "12 MG Road",
              city: "Pune",
              pincode: "411038",
              isDefault: true,
            },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
          ),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json()
    ).data.id as string;

    // 4. Customer 1 places Order #1 (DELIVERY: 1 kg Dal + 1 Parle-G = ₹160.00)
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/kaveri-mart/cart/items",
        "PUT",
        { productId: dalId, unitId: kg.id, unitQty: "1" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
      ),
      { params: Promise.resolve({ slug: "kaveri-mart" }) },
    );
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/kaveri-mart/cart/items",
        "PUT",
        { productId: parleId, unitId: pcs.id, unitQty: "1" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
      ),
      { params: Promise.resolve({ slug: "kaveri-mart" }) },
    );
    const order1 = (
      await (
        await postCheckout(
          makeReq(
            "http://localhost:3000/api/public/store/kaveri-mart/checkout",
            "POST",
            { fulfillmentType: "DELIVERY", addressId: addr1Id, paymentMethod: "COD" },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
            randomUUID(),
          ),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json()
    ).data;

    // Cross-tenant merchant B CANNOT access or mutate Shop A's order (404)
    expect(
      (
        await getMerchantOrderDetail(
          makeReq(`http://localhost:3000/api/v1/online-orders/${order1.id}`, "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchantB,
          }),
          { params: Promise.resolve({ id: order1.id }) },
        )
      ).status,
    ).toBe(404);

    // Customer cannot hit merchant orders API (401)
    expect(
      (
        await getMerchantOrders(
          makeReq("http://localhost:3000/api/v1/online-orders", "GET", undefined, {
            [CUSTOMER_SESSION_COOKIE_NAME]: cust1,
          }),
        )
      ).status,
    ).toBe(401);

    // Customer 2 cannot see or cancel Customer 1's order
    const cust2Orders = await (
      await getCustomerOrders(
        makeReq("http://localhost:3000/api/public/store/kaveri-mart/orders", "GET", undefined, {
          [CUSTOMER_SESSION_COOKIE_NAME]: cust2,
        }),
        { params: Promise.resolve({ slug: "kaveri-mart" }) },
      )
    ).json();
    expect(cust2Orders.data.items).toHaveLength(0);

    // Merchant A accepts Order #1 -> PREPARING with weight increase (1.100 kg dal = ₹154) & substitution (Parle -> Sugar = ₹45) => ₹199 > ₹160!
    const accRes = await postAccept(
      makeReq(`http://localhost:3000/api/v1/online-orders/${order1.id}/accept`, "POST", undefined, {
        [SESSION_COOKIE_NAME]: merchantA,
      }),
      { params: Promise.resolve({ id: order1.id }) },
    );
    expect(accRes.status).toBe(200);
    expect((await accRes.json()).data.orderStatus).toBe("ACCEPTED");

    const dalItem = order1.items.find((i: { productId: string }) => i.productId === dalId);
    const parleItem = order1.items.find((i: { productId: string }) => i.productId === parleId);

    const prepRes = await patchPrepare(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order1.id}/prepare`,
        "PATCH",
        {
          adjustmentNote: "Dal weighed 1.100kg and substituted biscuit with Sugar",
          items: [
            { orderItemId: dalItem.id, status: "PACKED", actualUnitQty: "1.100" },
            {
              orderItemId: parleItem.id,
              status: "SUBSTITUTED",
              actualUnitQty: "1",
              substituteProductId: sugarId,
            },
          ],
        },
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order1.id }) },
    );
    expect(prepRes.status).toBe(200);
    const prepJson = (await prepRes.json()).data;
    expect(prepJson.orderStatus).toBe("PREPARING");
    expect(prepJson.grandTotal).toBe("160.00");
    expect(prepJson.adjustedGrandTotal).toBe("199.00");
    expect(prepJson.requiresCustomerApproval).toBe(true);

    // Check reservations updated cleanly: Dal = 1100g, Parle = 0 (released), Sugar = 1 pc!
    const [dalBal, parleBal, sugarBal] = await Promise.all([
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId: storeAId, productId: dalId } },
      }),
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId: storeAId, productId: parleId } },
      }),
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId: storeAId, productId: sugarId } },
      }),
    ]);
    expect(dalBal.reservedQty.toFixed(3)).toBe("1100.000");
    expect(parleBal.reservedQty.toFixed(3)).toBe("0.000");
    expect(sugarBal.reservedQty.toFixed(3)).toBe("1.000");

    // Dispatch is BLOCKED (409 APPROVAL_REQUIRED) until customer approves
    const blockedDispatch = await postDispatch(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order1.id}/dispatch`,
        "POST",
        { assignedDeliveryNote: "Raju on bike" },
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order1.id }) },
    );
    expect(blockedDispatch.status).toBe(409);
    expect((await blockedDispatch.json()).error.code).toBe("APPROVAL_REQUIRED");

    // Wrong fulfillment transition rejected (ready-pickup on DELIVERY -> 400)
    await postApproveAdj(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order1.id}/approve-adjustment`,
        "POST",
        { approve: true },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
        randomUUID(),
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order1.id }) },
    );

    const wrongModeRes = await postReadyPickup(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order1.id}/ready-pickup`,
        "POST",
        undefined,
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order1.id }) },
    );
    expect(wrongModeRes.status).toBe(400);

    // Dispatch now SUCCEEDS!
    const okDispatch = await postDispatch(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order1.id}/dispatch`,
        "POST",
        { assignedDeliveryNote: "Raju on bike" },
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order1.id }) },
    );
    expect(okDispatch.status).toBe(200);
    expect((await okDispatch.json()).data.orderStatus).toBe("DISPATCHED");

    // Customer cannot cancel after dispatch (409)
    const lateCancel = await postCustomerCancel(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order1.id}/cancel`,
        "POST",
        { reason: "Changed mind" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
        randomUUID(),
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order1.id }) },
    );
    expect(lateCancel.status).toBe(409);

    // 5. Reject PENDING Order #2 -> Releases stock cleanly + invalid transition blocked
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/kaveri-mart/cart/items",
        "PUT",
        { productId: parleId, unitId: pcs.id, unitQty: "2" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust2 },
      ),
      { params: Promise.resolve({ slug: "kaveri-mart" }) },
    );
    const order2 = (
      await (
        await postCheckout(
          makeReq(
            "http://localhost:3000/api/public/store/kaveri-mart/checkout",
            "POST",
            { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust2 },
            randomUUID(),
          ),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json()
    ).data;

    expect(
      (
        await prisma.inventoryBalance.findUniqueOrThrow({
          where: { storeId_productId: { storeId: storeAId, productId: parleId } },
        })
      ).reservedQty.toFixed(3),
    ).toBe("2.000");

    const rejRes = await postReject(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order2.id}/reject`,
        "POST",
        { reason: "Shop closing early today" },
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order2.id }) },
    );
    expect(rejRes.status).toBe(200);
    expect((await rejRes.json()).data.orderStatus).toBe("REJECTED");
    expect(
      (
        await prisma.inventoryBalance.findUniqueOrThrow({
          where: { storeId_productId: { storeId: storeAId, productId: parleId } },
        })
      ).reservedQty.toFixed(3),
    ).toBe("0.000");

    // Cannot accept rejected order (409)
    expect(
      (
        await postAccept(
          makeReq(`http://localhost:3000/api/v1/online-orders/${order2.id}/accept`, "POST", undefined, {
            [SESSION_COOKIE_NAME]: merchantA,
          }),
          { params: Promise.resolve({ id: order2.id }) },
        )
      ).status,
    ).toBe(409);

    // 6. Customer Pre-Dispatch Cancel Order #3 (idempotent) + Reorder Order #1 into active cart!
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/kaveri-mart/cart/items",
        "PUT",
        { productId: parleId, unitId: pcs.id, unitQty: "3" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
      ),
      { params: Promise.resolve({ slug: "kaveri-mart" }) },
    );
    const order3 = (
      await (
        await postCheckout(
          makeReq(
            "http://localhost:3000/api/public/store/kaveri-mart/checkout",
            "POST",
            { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
            randomUUID(),
          ),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json()
    ).data;

    const cancelKey = randomUUID();
    const cancelRes = await postCustomerCancel(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order3.id}/cancel`,
        "POST",
        { reason: "Ordered wrong pack" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
        cancelKey,
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order3.id }) },
    );
    expect(cancelRes.status).toBe(200);
    expect((await cancelRes.json()).data.orderStatus).toBe("CANCELLED");

    const cancelReplay = await postCustomerCancel(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order3.id}/cancel`,
        "POST",
        { reason: "Ordered wrong pack" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
        cancelKey,
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order3.id }) },
    );
    expect(cancelReplay.headers.get("x-idempotent-replay")).toBe("true");

    // Reorder Order #1 (adds Toor Dal 1 kg & substituted Sugar 1 pc into cust1's cart!)
    const reorderRes = await postReorder(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order1.id}/reorder`,
        "POST",
        undefined,
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order1.id }) },
    );
    expect(reorderRes.status).toBe(200);
    const reorderJson = (await reorderRes.json()).data;
    expect(reorderJson.addedCount).toBe(2);
    expect(reorderJson.cart.itemCount).toBe(2);

    // Order #4: Merchant weighs Dal heavier -> Customer DECLINES adjustment ({ approve: false }) -> Cancelled + stock released
    const order4 = (
      await (
        await postCheckout(
          makeReq(
            "http://localhost:3000/api/public/store/kaveri-mart/checkout",
            "POST",
            { fulfillmentType: "PICKUP", paymentMethod: "PAY_AT_STORE" },
            { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
            randomUUID(),
          ),
          { params: Promise.resolve({ slug: "kaveri-mart" }) },
        )
      ).json()
    ).data;
    await postAccept(
      makeReq(`http://localhost:3000/api/v1/online-orders/${order4.id}/accept`, "POST", undefined, {
        [SESSION_COOKIE_NAME]: merchantA,
      }),
      { params: Promise.resolve({ id: order4.id }) },
    );
    const dalItem4 = order4.items.find((i: { productId: string }) => i.productId === dalId);
    await patchPrepare(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order4.id}/prepare`,
        "PATCH",
        {
          items: [{ orderItemId: dalItem4.id, status: "PACKED", actualUnitQty: "1.250" }],
        },
        { [SESSION_COOKIE_NAME]: merchantA },
      ),
      { params: Promise.resolve({ id: order4.id }) },
    );
    const declineRes = await postApproveAdj(
      makeReq(
        `http://localhost:3000/api/public/store/kaveri-mart/orders/${order4.id}/approve-adjustment`,
        "POST",
        { approve: false },
        { [CUSTOMER_SESSION_COOKIE_NAME]: cust1 },
        randomUUID(),
      ),
      { params: Promise.resolve({ slug: "kaveri-mart", orderId: order4.id }) },
    );
    expect(declineRes.status).toBe(200);
    const declineJson = (await declineRes.json()).data;
    expect(declineJson.orderStatus).toBe("CANCELLED");
    expect(declineJson.rejectionOrCancelReason).toBe("CUSTOMER_REJECTED_ADJUSTMENT");

    const dalBalFinal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: storeAId, productId: dalId } },
    });
    expect(dalBalFinal.reservedQty.toFixed(3)).toBe("1100.000"); // Only Dispatched order1 remains reserved!

    // Verify WhatsApp outbox logged status notifications best-effort
    const outboxCount = await prisma.whatsAppOutbox.count({
      where: { storeId: storeAId, messageType: "ORDER_UPDATE" },
    });
    expect(outboxCount).toBeGreaterThanOrEqual(4);
  }, 45000);
});
