import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";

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
  cookieHeader?: string,
  idempotencyKey?: string,
): NextRequest {
  const headers = new Headers({
    origin: "http://localhost:3000",
    host: "localhost:3000",
  });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);

  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function cleanAllTables() {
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

describe("Automatic post-billing & repayment WhatsApp dispatch (live PostgreSQL)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_API_URL;
    delete process.env.WHATSAPP_API_TOKEN;
    delete process.env.WHATSAPP_API_PROVIDER;
    delete process.env.WHATSAPP_META_TEMPLATE_BILL;
    delete process.env.WHATSAPP_META_TEMPLATE_LANGUAGE;
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("auto-sends bills & repayment receipts via Meta/webhook without blocking sales on API outage, and supports retry", async () => {
    const { POST: postBootstrap } = await import("@/app/api/v1/bootstrap/owner/route");
    const { PATCH: patchStore } = await import("@/app/api/v1/store/route");
    const { POST: postOpenReg } = await import("@/app/api/v1/cash-register/open/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { POST: postCustomer } = await import("@/app/api/v1/customers/route");
    const { POST: postSale } = await import("@/app/api/v1/sales/route");
    const { POST: postCustomerPayment } = await import(
      "@/app/api/v1/customers/[id]/payments/route"
    );
    const { POST: postRetry } = await import("@/app/api/v1/whatsapp/outbox/[id]/retry/route");

    const bootRes = await postBootstrap(
      makeJsonReq("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "AutoWA Kirana",
        storeName: "AutoWA Store",
        ownerName: "Owner Test",
        phone: "9811111111",
        username: "owner_autowa",
        password: "StrongPassword@123",
        gstRegistrationType: "UNREGISTERED",
        defaultLocale: "en",
      }),
    );
    expect(bootRes.status).toBe(201);
    const cookie = `${SESSION_COOKIE_NAME}=${extractSessionCookie(bootRes)}`;

    // Enable autoSendWhatsAppBill and autoSendWhatsAppReceipt via Store Settings API
    const patchRes = await patchStore(
      makeJsonReq(
        "http://localhost:3000/api/v1/store",
        "PATCH",
        {
          name: "AutoWA Store",
          gstRegistrationType: "UNREGISTERED",
          defaultLocale: "en",
          allowNegativeStock: true,
          autoSendWhatsAppBill: true,
          autoSendWhatsAppReceipt: true,
          expiryAlertDays: 30,
          defaultMinStock: 5,
        },
        cookie,
      ),
    );
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.data.autoSendWhatsAppBill).toBe(true);
    expect(patchJson.data.autoSendWhatsAppReceipt).toBe(true);

    const catRes = await postCategory(
      makeJsonReq("http://localhost:3000/api/v1/categories", "POST", { name: "Staples" }, cookie),
    );
    const catId = (await catRes.json()).data.id as string;

    const regRes = await postOpenReg(
      makeJsonReq(
        "http://localhost:3000/api/v1/cash-register/open",
        "POST",
        { openingCash: "2000.00" },
        cookie,
        randomUUID(),
      ),
    );
    expect(regRes.status).toBe(201);

    const unitsRes = await getUnits(makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, cookie));
    const units = (await unitsRes.json()).data as Array<{ id: string; symbol: string }>;
    const pcsUnit = units.find((u) => u.symbol === "pcs") ?? units[0]!;

    const prodRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Tata Salt 1kg",
          categoryId: catId,
          sku: "SALT-1KG-AUTO",
          measurementType: "COUNT",
          baseUnitId: pcsUnit.id,
          defaultPurchaseUnitId: pcsUnit.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsUnit.id,
          saleToBaseFactor: 1,
          mrp: "30.00",
          sellingPrice: "28.00",
          purchasePrice: "22.00",
          gstRate: "0.00",
          taxMode: "INCLUSIVE",
        },
        cookie,
        randomUUID(),
      ),
    );
    expect(prodRes.status).toBe(201);
    const prodId = (await prodRes.json()).data.id as string;

    const openStockRes = await postOpening(
      makeJsonReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        {
          productId: prodId,
          unitId: pcsUnit.id,
          qty: "50",
          unitCost: "22.00",
        },
        cookie,
        randomUUID(),
      ),
    );
    expect(openStockRes.status).toBe(201);

    const custRes = await postCustomer(
      makeJsonReq(
        "http://localhost:3000/api/v1/customers",
        "POST",
        { name: "Ramesh Buyer", phone: "9876543210", creditLimit: 5000 },
        cookie,
        randomUUID(),
      ),
    );
    expect(custRes.status).toBe(201);
    const customerId = (await custRes.json()).data.id as string;

    // 1. Configure Meta Cloud API with template and verify automatic bill send on Udhaar checkout
    process.env.WHATSAPP_API_URL = "https://graph.facebook.com/v21.0/99887766/messages";
    process.env.WHATSAPP_API_TOKEN = "meta-test-token";
    process.env.WHATSAPP_META_TEMPLATE_BILL = "bill_receipt";
    process.env.WHATSAPP_META_TEMPLATE_LANGUAGE = "en";

    const fetchMock = vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ messages: [{ id: "wamid.meta-auto-1" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const saleKey = randomUUID();
    const saleRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          customerId,
          items: [{ productId: prodId, unitId: pcsUnit.id, unitQty: 2 }],
          payments: [],
          creditAmount: 56,
        },
        cookie,
        saleKey,
      ),
    );
    expect(saleRes.status).toBe(201);
    const saleJson = await saleRes.json();
    expect(saleJson.data.whatsappAuto).toMatchObject({
      triggered: true,
      status: "SENT_API",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(firstPayload).toMatchObject({
      messaging_product: "whatsapp",
      to: "919876543210",
      type: "template",
      template: { name: "bill_receipt" },
    });

    // Replaying the exact same sale Idempotency-Key must NOT send a duplicate WhatsApp
    const replayRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          customerId,
          items: [{ productId: prodId, unitId: pcsUnit.id, unitQty: 2 }],
          payments: [],
          creditAmount: 56,
        },
        cookie,
        saleKey,
      ),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("X-Idempotent-Replay")).toBe("true");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Auto-send payment receipt when collecting Udhaar repayment
    const payRes = await postCustomerPayment(
      makeJsonReq(
        `http://localhost:3000/api/v1/customers/${customerId}/payments`,
        "POST",
        { amount: 26, paymentMethod: "UPI" },
        cookie,
        randomUUID(),
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(payRes.status).toBe(201);
    const payJson = await payRes.json();
    expect(payJson.data.whatsappAuto).toMatchObject({
      triggered: true,
      status: "SENT_API",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 3. Walk-in sale without phone succeeds cleanly and does not trigger WhatsApp
    const walkInRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          items: [{ productId: prodId, unitId: pcsUnit.id, unitQty: 1 }],
          payments: [{ paymentMethod: "CASH", amount: 28 }],
          creditAmount: 0,
        },
        cookie,
        randomUUID(),
      ),
    );
    expect(walkInRes.status).toBe(201);
    const walkInJson = await walkInRes.json();
    expect(walkInJson.data.whatsappAuto).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 4. WhatsApp outage (HTTP 500) must NEVER roll back the sale, and Retry recovers it
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: "Meta API temporarily unavailable" } }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const failedWaSaleRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          customerId,
          items: [{ productId: prodId, unitId: pcsUnit.id, unitQty: 1 }],
          payments: [{ paymentMethod: "CASH", amount: 28 }],
          creditAmount: 0,
        },
        cookie,
        randomUUID(),
      ),
    );
    expect(failedWaSaleRes.status).toBe(201);
    const failedWaSaleJson = await failedWaSaleRes.json();
    expect(failedWaSaleJson.data.whatsappAuto).toMatchObject({
      triggered: true,
      status: "FAILED",
    });
    const outboxId = failedWaSaleJson.data.whatsappAuto.outboxId as string;

    // Now simulate WhatsApp API coming back online and hit Retry endpoint
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ messages: [{ id: "wamid.retry-ok" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const retryRes = await postRetry(
      makeJsonReq(
        `http://localhost:3000/api/v1/whatsapp/outbox/${outboxId}/retry`,
        "POST",
        undefined,
        cookie,
      ),
      { params: Promise.resolve({ id: outboxId }) },
    );
    expect(retryRes.status).toBe(200);
    const retryJson = await retryRes.json();
    expect(retryJson.data.status).toBe("SENT_API");
    expect(retryJson.data.externalMessageId).toBe("wamid.retry-ok");
    expect(retryJson.data.errorMessage).toBeNull();

    // Retrying an already-sent entry returns 409 conflict
    const secondRetryRes = await postRetry(
      makeJsonReq(
        `http://localhost:3000/api/v1/whatsapp/outbox/${outboxId}/retry`,
        "POST",
        undefined,
        cookie,
      ),
      { params: Promise.resolve({ id: outboxId }) },
    );
    expect(secondRetryRes.status).toBe(409);
  });
});
