import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateManagementPnl } from "@/modules/accounting/pnl.service";
import { verifyIntegrity } from "@/modules/accounting/reconciliation.service";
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

describe("SaaS Phase 8 — Online Fulfillment -> createSale(), Refund & 7/7 Integrity Reconciliation (SAAS-014)", () => {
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

  it("fulfills online order via canonical createSale() with single stock deduction, exact P&L channel split, 7/7 integrity, and full refund void reversal", async () => {
    const { POST: postOnboard } = await import("@/app/api/v1/onboarding/tenant/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { PATCH: patchStorefrontSettings } = await import(
      "@/app/api/v1/storefront-settings/route"
    );
    const { POST: postSale } = await import("@/app/api/v1/sales/route");

    const { POST: postAccept } = await import("@/app/api/v1/online-orders/[id]/accept/route");
    const { PATCH: patchPrepare } = await import(
      "@/app/api/v1/online-orders/[id]/prepare/route"
    );
    const { POST: postDispatch } = await import(
      "@/app/api/v1/online-orders/[id]/dispatch/route"
    );
    const { POST: postDeliver } = await import(
      "@/app/api/v1/online-orders/[id]/deliver/route"
    );
    const { POST: postRefund } = await import(
      "@/app/api/v1/online-orders/[id]/refund/route"
    );
    const { GET: getReport } = await import("@/app/api/v1/reports/[reportType]/route");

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

    // 1. Onboard Shop A (CORE_ONLINE)
    const shopRes = await postOnboard(
      makeReq("http://localhost:3000/api/v1/onboarding/tenant", "POST", {
        businessName: "Annapurna Kirana Pvt Ltd",
        storeName: "Annapurna Store",
        storeSlug: "annapurna-store",
        planCode: "CORE_ONLINE",
        gstRegistrationType: "REGULAR",
        gstin: "27ABCDE1234F1Z5",
        ownerName: "Owner",
        username: "owner",
        password: "Password@123",
      }),
    );
    expect(shopRes.status).toBe(201);
    const shopJson = await shopRes.json();
    const storeId = shopJson.data.store.id as string;
    const merchant = extractNamedCookie(shopRes, SESSION_COOKIE_NAME);

    await patchStorefrontSettings(
      makeReq(
        "http://localhost:3000/api/v1/storefront-settings",
        "PATCH",
        {
          slug: "annapurna-store",
          storefrontEnabled: true,
          onlineOrderingEnabled: true,
          deliveryEnabled: true,
          pickupEnabled: true,
          minOrderAmount: "50.00",
          deliveryFee: "25.00",
          freeDeliveryAbove: "500.00",
          serviceablePincodes: ["411038"],
          estimatedPrepMins: 20,
        },
        { [SESSION_COOKIE_NAME]: merchant },
      ),
    );

    const catId = (
      await (
        await postCategory(
          makeReq(
            "http://localhost:3000/api/v1/categories",
            "POST",
            { name: "Staples" },
            { [SESSION_COOKIE_NAME]: merchant },
          ),
        )
      ).json()
    ).data.id as string;

    const units = (
      await (
        await getUnits(
          makeReq("http://localhost:3000/api/v1/units", "GET", undefined, {
            [SESSION_COOKIE_NAME]: merchant,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pcs = units.find((u) => u.code === "pcs")!;
    const g = units.find((u) => u.code === "g")!;
    const kg = units.find((u) => u.code === "kg")!;

    // Loose Dal: COGS ₹100/kg, Sell ₹140/kg, opening = 10 kg (10,000 g, WAC ₹0.10/g, asset ₹1,000.00)
    const dalId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Toor Dal Loose",
              categoryId: catId,
              sku: "DAL-FIN",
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
            { [SESSION_COOKIE_NAME]: merchant },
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
        { [SESSION_COOKIE_NAME]: merchant },
        randomUUID(),
      ),
    );

    // Packaged Oil: COGS ₹120/pc, Sell ₹150/pc, GST 5% INCLUSIVE, opening = 5 pcs (asset ₹600.00)
    const oilId = (
      await (
        await postProduct(
          makeReq(
            "http://localhost:3000/api/v1/products",
            "POST",
            {
              name: "Sunflower Oil 1L",
              categoryId: catId,
              sku: "OIL-1L",
              baseUnitId: pcs.id,
              defaultPurchaseUnitId: pcs.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcs.id,
              saleToBaseFactor: 1,
              purchasePrice: "120.00",
              mrp: "165.00",
              sellingPrice: "150.00",
              gstRate: "5",
              taxMode: "INCLUSIVE",
              onlineVisible: true,
            },
            { [SESSION_COOKIE_NAME]: merchant },
            randomUUID(),
          ),
        )
      ).json()
    ).data.id as string;
    await postOpening(
      makeReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: oilId, unitId: pcs.id, qty: "5", unitCost: "120.00" },
        { [SESSION_COOKIE_NAME]: merchant },
        randomUUID(),
      ),
    );

    // 2. Counter POS sale: 1 pc Oil = ₹150 CASH (taxable ₹142.86, GST ₹7.14, COGS ₹120.00)
    const posRes = await postSale(
      makeReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          items: [{ productId: oilId, unitId: pcs.id, unitQty: 1, lineDiscountAmount: 0 }],
          payments: [{ paymentMethod: "CASH", amount: 150 }],
          creditAmount: 0,
        },
        { [SESSION_COOKIE_NAME]: merchant },
        randomUUID(),
      ),
    );
    expect(posRes.status).toBe(201);

    // 3. Customer OTP sign-in + Address + Online Order: 1.000 kg Dal (₹140) + 1 pc Oil (₹150) + Delivery Fee (₹25) = ₹315.00
    const otpReq = await (
      await postOtpRequest(
        makeReq("http://localhost:3000/api/public/store/annapurna-store/auth/otp/request", "POST", {
          phone: "9876543210",
        }),
        { params: Promise.resolve({ slug: "annapurna-store" }) },
      )
    ).json();
    const verRes = await postOtpVerify(
      makeReq("http://localhost:3000/api/public/store/annapurna-store/auth/otp/verify", "POST", {
        challengeId: otpReq.data.challengeId,
        phone: "9876543210",
        otp: otpReq.data.devOtpPreview,
        fullName: "Rohan Joshi",
      }),
      { params: Promise.resolve({ slug: "annapurna-store" }) },
    );
    const custCookie = extractNamedCookie(verRes, CUSTOMER_SESSION_COOKIE_NAME);

    const addrId = (
      await (
        await postAddress(
          makeReq(
            "http://localhost:3000/api/public/store/annapurna-store/addresses",
            "POST",
            {
              label: "Home",
              recipientName: "Rohan Joshi",
              phone: "9876543210",
              line1: "45 Karve Road",
              city: "Pune",
              pincode: "411038",
              isDefault: true,
            },
            { [CUSTOMER_SESSION_COOKIE_NAME]: custCookie },
          ),
          { params: Promise.resolve({ slug: "annapurna-store" }) },
        )
      ).json()
    ).data.id as string;

    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/annapurna-store/cart/items",
        "PUT",
        { productId: dalId, unitId: kg.id, unitQty: "1.000" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custCookie },
      ),
      { params: Promise.resolve({ slug: "annapurna-store" }) },
    );
    await putCartItem(
      makeReq(
        "http://localhost:3000/api/public/store/annapurna-store/cart/items",
        "PUT",
        { productId: oilId, unitId: pcs.id, unitQty: "1" },
        { [CUSTOMER_SESSION_COOKIE_NAME]: custCookie },
      ),
      { params: Promise.resolve({ slug: "annapurna-store" }) },
    );

    const order = (
      await (
        await postCheckout(
          makeReq(
            "http://localhost:3000/api/public/store/annapurna-store/checkout",
            "POST",
            { fulfillmentType: "DELIVERY", addressId: addrId, paymentMethod: "COD" },
            { [CUSTOMER_SESSION_COOKIE_NAME]: custCookie },
            randomUUID(),
          ),
          { params: Promise.resolve({ slug: "annapurna-store" }) },
        )
      ).json()
    ).data;
    expect(order.grandTotal).toBe("315.00");

    // 4. Merchant accepts -> prepares (packs cleanly) -> dispatches
    await postAccept(
      makeReq(`http://localhost:3000/api/v1/online-orders/${order.id}/accept`, "POST", undefined, {
        [SESSION_COOKIE_NAME]: merchant,
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    await patchPrepare(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order.id}/prepare`,
        "PATCH",
        { items: [] },
        { [SESSION_COOKIE_NAME]: merchant },
      ),
      { params: Promise.resolve({ id: order.id }) },
    );
    await postDispatch(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order.id}/dispatch`,
        "POST",
        { assignedDeliveryNote: "Out with Suresh" },
        { [SESSION_COOKIE_NAME]: merchant },
      ),
      { params: Promise.resolve({ id: order.id }) },
    );

    // 5. Deliver & Collect UPI payment (idempotent!) -> MUST create Sale once & deduct stock ONCE!
    const deliverKey = randomUUID();
    const deliverRes = await postDeliver(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order.id}/deliver`,
        "POST",
        { paymentChannel: "UPI", referenceNumber: "UPI-987654" },
        { [SESSION_COOKIE_NAME]: merchant },
        deliverKey,
      ),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(deliverRes.status).toBe(200);
    const delivered = (await deliverRes.json()).data;
    expect(delivered.orderStatus).toBe("DELIVERED");
    expect(delivered.paymentStatus).toBe("PAID");
    expect(delivered.saleId).toBeTruthy();

    // Replay same idempotency key returns identical result without duplicate Sale or deduction
    const deliverReplay = await postDeliver(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order.id}/deliver`,
        "POST",
        { paymentChannel: "UPI", referenceNumber: "UPI-987654" },
        { [SESSION_COOKIE_NAME]: merchant },
        deliverKey,
      ),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(deliverReplay.headers.get("x-idempotent-replay")).toBe("true");
    expect((await deliverReplay.json()).data.saleId).toBe(delivered.saleId);

    // Verify SINGLE deduction & reservation cleanup
    const [dalBal, oilBal, resStatuses, dalSaleMovements] = await Promise.all([
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId, productId: dalId } },
      }),
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId, productId: oilId } },
      }),
      prisma.inventoryReservation.findMany({ where: { orderId: order.id } }),
      prisma.stockMovement.findMany({
        where: { storeId, productId: dalId, movementType: "SALE_OUT" },
      }),
    ]);

    expect(dalBal.onHandQty.toFixed(3)).toBe("9000.000"); // 10,000 - 1,000 once!
    expect(dalBal.reservedQty.toFixed(3)).toBe("0.000");
    expect(oilBal.onHandQty.toFixed(3)).toBe("3.000"); // 5 - 1 (POS) - 1 (Online)
    expect(oilBal.reservedQty.toFixed(3)).toBe("0.000");
    expect(resStatuses.every((r) => r.status === "CONSUMED")).toBe(true);
    expect(dalSaleMovements).toHaveLength(1);

    // 6. Verify 7/7 integrity reconciliation!
    const integrityAfterDeliver = await verifyIntegrity(storeId);
    expect(integrityAfterDeliver.ok).toBe(true);
    expect(integrityAfterDeliver.passedCount).toBe(7);

    // Verify zero auto-Udhaar contamination
    expect(await prisma.customer.count({ where: { storeId } })).toBe(0);

    // 7. Verify P&L channel split & Sales/Online-Sales reports!
    const pnl = await generateManagementPnl(storeId, { preset: "today" });
    expect(pnl.reconciliation.ok).toBe(true);
    expect(pnl.reconciliation.passedCount).toBe(7);
    expect(pnl.channelSales?.counterPos).toEqual({
      count: 1,
      taxableRevenue: "142.86",
      grandTotal: "150.00",
    });
    expect(pnl.channelSales?.onlineOrders).toEqual({
      count: 1,
      taxableRevenue: "307.86", // 140 (Dal 0%) + 142.86 (Oil ex-GST) + 25 (Delivery)
      grandTotal: "315.00",
    });
    expect(pnl.current.grossSalesRevenue).toBe("450.72"); // 142.86 + 307.86
    expect(pnl.current.cogs).toBe("340.00"); // 120 (POS oil) + 100 (Online dal) + 120 (Online oil)
    expect(pnl.periodCashFlow.cashIn).toBe("150.00");
    expect(pnl.periodCashFlow.upiIn).toBe("315.00");

    const salesReportRes = await getReport(
      makeReq("http://localhost:3000/api/v1/reports/sales?preset=today", "GET", undefined, {
        [SESSION_COOKIE_NAME]: merchant,
      }),
      { params: Promise.resolve({ reportType: "sales" }) },
    );
    expect(salesReportRes.status).toBe(200);
    const salesReport = (await salesReportRes.json()).data;
    expect(salesReport.rows).toHaveLength(2);
    expect(salesReport.rows.map((r: { channel: string }) => r.channel).sort()).toEqual([
      "Counter POS",
      "Online Store",
    ]);

    const onlineReportRes = await getReport(
      makeReq("http://localhost:3000/api/v1/reports/online-sales?preset=today", "GET", undefined, {
        [SESSION_COOKIE_NAME]: merchant,
      }),
      { params: Promise.resolve({ reportType: "online-sales" }) },
    );
    expect(onlineReportRes.status).toBe(200);
    const onlineReport = (await onlineReportRes.json()).data;
    expect(onlineReport.rows).toHaveLength(1);
    expect(onlineReport.rows[0].orderStatus).toBe("DELIVERED");
    expect(onlineReport.rows[0].paymentStatus).toBe("PAID");

    // 8. Refund & Void delivered order -> restores stock at frozen WAC, voids Sale, Cashbook OUT, 7/7 integrity STILL holds!
    const refundRes = await postRefund(
      makeReq(
        `http://localhost:3000/api/v1/online-orders/${order.id}/refund`,
        "POST",
        { reason: "Customer returned damaged jar at door" },
        { [SESSION_COOKIE_NAME]: merchant },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(refundRes.status).toBe(200);
    const refunded = (await refundRes.json()).data;
    expect(refunded.orderStatus).toBe("CANCELLED");
    expect(refunded.paymentStatus).toBe("REFUNDED");

    const [dalAfterRefund, oilAfterRefund, voidedSale] = await Promise.all([
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId, productId: dalId } },
      }),
      prisma.inventoryBalance.findUniqueOrThrow({
        where: { storeId_productId: { storeId, productId: oilId } },
      }),
      prisma.sale.findUniqueOrThrow({ where: { id: delivered.saleId } }),
    ]);

    expect(dalAfterRefund.onHandQty.toFixed(3)).toBe("10000.000");
    expect(oilAfterRefund.onHandQty.toFixed(3)).toBe("4.000"); // 5 - 1 (Counter POS only)
    expect(voidedSale.status).toBe("CANCELLED");

    const integrityAfterRefund = await verifyIntegrity(storeId);
    expect(integrityAfterRefund.ok).toBe(true);
    expect(integrityAfterRefund.passedCount).toBe(7);

    const pnlAfterRefund = await generateManagementPnl(storeId, { preset: "today" });
    expect(pnlAfterRefund.channelSales?.onlineOrders.count).toBe(0);
    expect(pnlAfterRefund.current.grossSalesRevenue).toBe("142.86");
    expect(pnlAfterRefund.current.cogs).toBe("120.00");
    expect(pnlAfterRefund.periodCashFlow.upiOut).toBe("315.00");
  }, 45000);
});
