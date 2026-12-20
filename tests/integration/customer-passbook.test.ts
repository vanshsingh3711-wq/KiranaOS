import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { getCustomerById } from "@/modules/customers/customer.queries";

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

describe("Customer Passbook (/khata/[token]) & 2-Way WhatsApp live PostgreSQL integration", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("protects itemized purchase history via last-4 phone lock, unlocks via HMAC cookie, serves PDFs, sends WhatsApp receipts, and revokes tokens cleanly", async () => {
    const { POST: postBootstrap } = await import("@/app/api/v1/bootstrap/owner/route");
    const { PATCH: patchStore } = await import("@/app/api/v1/store/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { POST: postCustomer } = await import("@/app/api/v1/customers/route");
    const { POST: postOpenReg } = await import("@/app/api/v1/cash-register/open/route");
    const { POST: postSale } = await import("@/app/api/v1/sales/route");
    const { POST: postPayment } = await import("@/app/api/v1/customers/[id]/payments/route");
    const { POST: postOutbox } = await import("@/app/api/v1/whatsapp/outbox/route");
    const { POST: postPassbookAction } = await import(
      "@/app/api/v1/customers/[id]/passbook/route"
    );
    const { GET: getPublicKhata } = await import("@/app/api/public/khata/[token]/route");
    const { POST: postVerifyKhata } = await import("@/app/api/public/khata/[token]/verify/route");
    const { GET: getPublicSalePdf } = await import(
      "@/app/api/public/khata/[token]/sales/[saleId]/pdf/route"
    );

    const bootRes = await postBootstrap(
      makeJsonReq("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Passbook Test Kirana Pvt Ltd",
        storeName: "Passbook Kirana Main",
        phone: "9876543210",
        gstRegistrationType: "UNREGISTERED",
        defaultLocale: "en",
        ownerName: "Ramesh Owner",
        username: "pb_owner",
        password: "PassbookPass@123",
      }),
    );
    const bootJson = await bootRes.json();
    expect(bootRes.status).toBe(201);
    const storeId = bootJson.data.store.id as string;
    const sessionToken = extractSessionCookie(bootRes);
    const authCookie = `${SESSION_COOKIE_NAME}=${sessionToken}`;

    // Save Store UPI ID via PATCH /api/v1/store
    const upiPatchRes = await patchStore(
      makeJsonReq(
        "http://localhost:3000/api/v1/store",
        "PATCH",
        {
          name: "Passbook Kirana Main",
          phone: "9876543210",
          upiId: "passbookshop@okicici",
          gstRegistrationType: "UNREGISTERED",
          defaultLocale: "en",
          allowNegativeStock: false,
          expiryAlertDays: 30,
          defaultMinStock: 5,
        },
        authCookie,
      ),
    );
    expect(upiPatchRes.status).toBe(200);

    await postOpenReg(
      makeJsonReq(
        "http://localhost:3000/api/v1/cash-register/open",
        "POST",
        { openingCash: "2000.00" },
        authCookie,
        randomUUID(),
      ),
    );

    const catRes = await postCategory(
      makeJsonReq(
        "http://localhost:3000/api/v1/categories",
        "POST",
        { name: "Pulses" },
        authCookie,
      ),
    );
    const categoryId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnits(
      makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, authCookie),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const kgUnit = units.find((u) => u.code === "kg")!;
    const gUnit = units.find((u) => u.code === "g")!;

    const prodRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Toor Dal Loose",
          categoryId,
          sku: "DAL-PB-1",
          baseUnitId: gUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: kgUnit.id,
          saleToBaseFactor: 1000,
          purchasePrice: "110.00",
          mrp: "160.00",
          sellingPrice: "140.00",
          gstRate: "0.00",
          taxMode: "INCLUSIVE",
          measurementType: "MASS",
          isLoose: true,
        },
        authCookie,
        randomUUID(),
      ),
    );
    const prodJson = await prodRes.json();
    expect(prodRes.status).toBe(201);
    const productId = prodJson.data.id as string;

    const openRes = await postOpening(
      makeJsonReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        {
          productId,
          unitId: kgUnit.id,
          qty: "50",
          unitCost: "110.00",
        },
        authCookie,
        randomUUID(),
      ),
    );
    expect(openRes.status).toBe(201);

    const custRes = await postCustomer(
      makeJsonReq(
        "http://localhost:3000/api/v1/customers",
        "POST",
        {
          name: "Sunita Patil",
          phone: "9823045112",
          creditLimit: "5000.00",
        },
        authCookie,
        randomUUID(),
      ),
    );
    const custJson = await custRes.json();
    expect(custRes.status).toBe(201);
    const customerId = custJson.data.id as string;
    const passbookToken = custJson.data.passbookToken as string;
    expect(passbookToken.length).toBeGreaterThanOrEqual(20);

    // 1. Sell 1.5 kg Toor Dal (₹210) -> Pay ₹60 Cash + ₹150 Udhaar
    const saleRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          customerId,
          items: [{ productId, unitId: kgUnit.id, unitQty: "1.5" }],
          payments: [{ paymentMethod: "CASH", amount: "60.00" }],
          creditAmount: "150.00",
        },
        authCookie,
        randomUUID(),
      ),
    );
    const saleJson = await saleRes.json();
    expect(saleRes.status).toBe(201);
    const saleId = saleJson.data.id as string;

    // 2. Customer repays ₹50 via UPI -> Remaining Udhaar should be ₹100.00
    const payRes = await postPayment(
      makeJsonReq(
        `http://localhost:3000/api/v1/customers/${customerId}/payments`,
        "POST",
        {
          amount: "50.00",
          paymentMethod: "UPI",
          referenceNumber: "UPI-5001",
          notes: "Partial payment",
        },
        authCookie,
        randomUUID(),
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    const payJson = await payRes.json();
    expect(payRes.status).toBe(201);
    const paymentId = payJson.data.id as string;
    expect(paymentId).toBeTruthy();

    // 3. Unverified public GET must stay LOCKED with zero transaction/item leakage
    const lockedRes = await getPublicKhata(
      makeJsonReq(`http://localhost:3000/api/public/khata/${passbookToken}`, "GET"),
      { params: Promise.resolve({ token: passbookToken }) },
    );
    const lockedJson = await lockedRes.json();
    expect(lockedRes.status).toBe(200);
    expect(lockedJson.data.status).toBe("LOCKED");
    expect(lockedJson.data.bills).toBeUndefined();
    expect(lockedJson.data.customer).toBeUndefined();

    // 4. Wrong last-4 digits must fail; correct "5112" sets verification cookie
    const badVerify = await postVerifyKhata(
      makeJsonReq(`http://localhost:3000/api/public/khata/${passbookToken}/verify`, "POST", {
        last4: "9999",
      }),
      { params: Promise.resolve({ token: passbookToken }) },
    );
    expect(badVerify.status).toBe(400);

    const goodVerify = await postVerifyKhata(
      makeJsonReq(`http://localhost:3000/api/public/khata/${passbookToken}/verify`, "POST", {
        last4: "5112",
      }),
      { params: Promise.resolve({ token: passbookToken }) },
    );
    expect(goodVerify.status).toBe(200);
    const setCookieHeader = goodVerify.headers.get("set-cookie") || "";
    const unlockCookiePair = setCookieHeader.split(";")[0]!;
    expect(unlockCookiePair).toContain("kirana_khata_");

    // 5. Unlocked GET exposes full itemized purchases, repayments, ledger & store UPI Pay URL
    const unlockedRes = await getPublicKhata(
      makeJsonReq(
        `http://localhost:3000/api/public/khata/${passbookToken}`,
        "GET",
        undefined,
        unlockCookiePair,
      ),
      { params: Promise.resolve({ token: passbookToken }) },
    );
    const unlockedJson = await unlockedRes.json();
    expect(unlockedRes.status).toBe(200);
    expect(unlockedJson.data.status).toBe("UNLOCKED");
    expect(unlockedJson.data.customer.currentBalance).toBe("100.00");
    expect(unlockedJson.data.customer.upiPayUrl).toContain("pa=passbookshop%40okicici");
    expect(unlockedJson.data.customer.upiPayUrl).toContain("am=100.00");
    expect(unlockedJson.data.bills).toHaveLength(1);
    expect(unlockedJson.data.bills[0].items[0].productName).toBe("Toor Dal Loose");
    expect(unlockedJson.data.bills[0].items[0].unitQty).toBe("1.500");
    expect(unlockedJson.data.bills[0].items[0].lineTotal).toBe("210.00");
    expect(unlockedJson.data.payments).toHaveLength(1);
    expect(unlockedJson.data.payments[0].amount).toBe("50.00");

    // 6. Unlocked customer can download itemized PDF receipt
    const pdfRes = await getPublicSalePdf(
      makeJsonReq(
        `http://localhost:3000/api/public/khata/${passbookToken}/sales/${saleId}/pdf`,
        "GET",
        undefined,
        unlockCookiePair,
      ),
      { params: Promise.resolve({ token: passbookToken, saleId }) },
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");

    // 7. WhatsApp PAYMENT_RECEIPT + PASSBOOK_LINK include passbook link & remaining balance
    const waReceiptRes = await postOutbox(
      makeJsonReq(
        "http://localhost:3000/api/v1/whatsapp/outbox",
        "POST",
        {
          messageType: "PAYMENT_RECEIPT",
          paymentId,
          customerId,
        },
        authCookie,
        randomUUID(),
      ),
    );
    const waReceiptJson = await waReceiptRes.json();
    expect(waReceiptRes.status).toBe(201);
    expect(waReceiptJson.data.messageBody).toContain("₹50.00");
    expect(waReceiptJson.data.messageBody).toContain("₹100.00");
    expect(waReceiptJson.data.messageBody).toContain(`/khata/${passbookToken}`);

    // 8. Shopkeeper resets token -> old link immediately returns 404, new link works
    const resetRes = await postPassbookAction(
      makeJsonReq(
        `http://localhost:3000/api/v1/customers/${customerId}/passbook`,
        "POST",
        { action: "REGENERATE" },
        authCookie,
      ),
      { params: Promise.resolve({ id: customerId }) },
    );
    const resetJson = await resetRes.json();
    expect(resetRes.status).toBe(200);
    const newToken = resetJson.data.passbookToken as string;
    expect(newToken).not.toBe(passbookToken);

    const oldAfterReset = await getPublicKhata(
      makeJsonReq(
        `http://localhost:3000/api/public/khata/${passbookToken}`,
        "GET",
        undefined,
        unlockCookiePair,
      ),
      { params: Promise.resolve({ token: passbookToken }) },
    );
    expect(oldAfterReset.status).toBe(404);

    const custCheck = await getCustomerById(storeId, customerId);
    expect(custCheck.passbookToken).toBe(newToken);
  });
});
