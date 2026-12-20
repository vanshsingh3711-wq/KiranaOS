import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
import { verifyIntegrity } from "@/modules/accounting/reconciliation.service";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { verifyCustomerReceivableIntegrity } from "@/modules/customers/customer.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postLoginRoute: (req: NextRequest) => Promise<Response>;
let postStaffRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let getCustomerByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let getCustomerLedgerRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postCustomerPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postVoidCustomerPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string; paymentId: string }> },
) => Promise<Response>;

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeRequest(
  url: string,
  method: string,
  options?: { body?: unknown; cookie?: string; idempotencyKey?: string },
): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.cookie}`);
  }
  if (options?.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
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

describe("Customer Payment Undo live PostgreSQL integration", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postStaffRoute } = await import("@/app/api/v1/staff/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ GET: getCustomerByIdRoute } = await import("@/app/api/v1/customers/[id]/route"));
    ({ GET: getCustomerLedgerRoute } = await import("@/app/api/v1/customers/[id]/ledger/route"));
    ({ POST: postCustomerPaymentRoute } = await import(
      "@/app/api/v1/customers/[id]/payments/route"
    ));
    ({ POST: postVoidCustomerPaymentRoute } = await import(
      "@/app/api/v1/customers/[id]/payments/[paymentId]/void/route"
    ));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  async function seedStoreWithCustomerSale() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "UndoTest Kirana Co",
          storeName: "Ganesh Mart",
          ownerName: "Ramesh Kulkarni",
          username: "ownerundo",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Staples" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Tata Salt 1kg",
          sku: "SALT-1K",
          categoryId: catId,
          baseUnitId: pktId,
          defaultPurchaseUnitId: pktId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktId,
          saleToBaseFactor: 1,
          purchasePrice: "80.00",
          mrp: "100.00",
          sellingPrice: "100.00",
          gstRate: "0.00",
        },
      }),
    );
    const product = (await prodRes.json()).data;

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: product.id,
          unitId: pktId,
          qty: "30",
          unitCost: "80.00",
        },
      }),
    );

    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Mahesh Sharma", paymentTermsDays: 15 },
      }),
    );
    const customer = (await custRes.json()).data;

    // ₹1,000 credit sale
    const saleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: customer.id,
          items: [{ productId: product.id, unitId: pktId, unitQty: "10" }],
          payments: [],
          creditAmount: "1000.00",
        },
      }),
    );
    expect(saleRes.status).toBe(201);

    return { storeId: store.id, ownerCookie, customerId: customer.id as string };
  }

  it("reverses CASH and UPI repayments cleanly, preserves audit trail, restores ageing, and passes all 7 integrity checks", async () => {
    const ctx = await seedStoreWithCustomerSale();

    // 1. Record ₹400 CASH repayment and ₹600 UPI repayment -> ₹0 due
    const cashPayRes = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${ctx.customerId}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "400.00", paymentMethod: "CASH", notes: "Accidental cash" },
      }),
      { params: Promise.resolve({ id: ctx.customerId }) },
    );
    expect(cashPayRes.status).toBe(201);
    const cashPay = (await cashPayRes.json()).data;

    const upiPayRes = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${ctx.customerId}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "600.00", paymentMethod: "UPI", referenceNumber: "UPI-999" },
      }),
      { params: Promise.resolve({ id: ctx.customerId }) },
    );
    expect(upiPayRes.status).toBe(201);
    const upiPay = (await upiPayRes.json()).data;
    expect(upiPay.balanceAfter).toBe("0.00");

    // 2. Undo the ₹400 CASH payment with idempotency key
    const undoCashKey = randomUUID();
    const undoCashRes = await postVoidCustomerPaymentRoute(
      makeRequest(
        `http://localhost:3000/api/v1/customers/${ctx.customerId}/payments/${cashPay.id}/void`,
        "POST",
        {
          cookie: ctx.ownerCookie,
          idempotencyKey: undoCashKey,
          body: { reason: "Wrong customer cash entry" },
        },
      ),
      { params: Promise.resolve({ id: ctx.customerId, paymentId: cashPay.id }) },
    );
    expect(undoCashRes.status).toBe(200);
    const undoCashBody = await undoCashRes.json();
    expect(undoCashBody.ok).toBe(true);
    expect(undoCashBody.data.status).toBe("REVERSED");
    expect(undoCashBody.data.amount).toBe("400.00");
    expect(undoCashBody.data.balanceAfter).toBe("400.00");

    // Idempotent replay with same key returns same response without creating extra rows
    const replayRes = await postVoidCustomerPaymentRoute(
      makeRequest(
        `http://localhost:3000/api/v1/customers/${ctx.customerId}/payments/${cashPay.id}/void`,
        "POST",
        {
          cookie: ctx.ownerCookie,
          idempotencyKey: undoCashKey,
          body: { reason: "Wrong customer cash entry" },
        },
      ),
      { params: Promise.resolve({ id: ctx.customerId, paymentId: cashPay.id }) },
    );
    expect(replayRes.status).toBe(200);
    const replayBody = await replayRes.json();
    expect(replayBody.data.journalEntryNumber).toBe(undoCashBody.data.journalEntryNumber);

    // Double reversal with a NEW idempotency key is rejected cleanly
    const dupUndoRes = await postVoidCustomerPaymentRoute(
      makeRequest(
        `http://localhost:3000/api/v1/customers/${ctx.customerId}/payments/${cashPay.id}/void`,
        "POST",
        {
          cookie: ctx.ownerCookie,
          idempotencyKey: randomUUID(),
          body: { reason: "Second reversal attempt" },
        },
      ),
      { params: Promise.resolve({ id: ctx.customerId, paymentId: cashPay.id }) },
    );
    expect(dupUndoRes.status).toBe(409);
    const dupUndoBody = await dupUndoRes.json();
    expect(dupUndoBody.error.code).toBe("ALREADY_REVERSED");

    // Check GL & Ageing after CASH reversal (AR=400, Cash=0, UPI=600)
    expect((await getAccountBalance(prisma, ctx.storeId, "1000")).netBalance.toFixed(2)).toBe("0.00");
    expect((await getAccountBalance(prisma, ctx.storeId, "1010")).netBalance.toFixed(2)).toBe("600.00");
    expect((await getAccountBalance(prisma, ctx.storeId, "1200")).netBalance.toFixed(2)).toBe("400.00");

    const custDetailAfterCashUndo = await (
      await getCustomerByIdRoute(
        makeRequest(`http://localhost:3000/api/v1/customers/${ctx.customerId}`, "GET", {
          cookie: ctx.ownerCookie,
        }),
        { params: Promise.resolve({ id: ctx.customerId }) },
      )
    ).json();
    expect(custDetailAfterCashUndo.data.currentBalance).toBe("400.00");
    expect(custDetailAfterCashUndo.data.ageing.currentBalance).toBe("400.00");
    expect(custDetailAfterCashUndo.data.ageing.notYetDue).toBe("400.00");

    // Check ledger status flags
    const ledgerJson = await (
      await getCustomerLedgerRoute(
        makeRequest(`http://localhost:3000/api/v1/customers/${ctx.customerId}/ledger`, "GET", {
          cookie: ctx.ownerCookie,
        }),
        { params: Promise.resolve({ id: ctx.customerId }) },
      )
    ).json();
    const cashRow = ledgerJson.data.find((r: { referenceId: string }) => r.referenceId === cashPay.id);
    const upiRow = ledgerJson.data.find((r: { referenceId: string }) => r.referenceId === upiPay.id);
    const reversalRow = ledgerJson.data.find(
      (r: { entryType: string }) => r.entryType === "PAYMENT_REVERSAL_DEBIT",
    );
    expect(cashRow.paymentStatus).toBe("REVERSED");
    expect(upiRow.paymentStatus).toBe("POSTED");
    expect(reversalRow.debitAmount).toBe("400.00");

    // 3. Undo the ₹600 UPI payment -> balance restored to ₹1,000.00
    const undoUpiRes = await postVoidCustomerPaymentRoute(
      makeRequest(
        `http://localhost:3000/api/v1/customers/${ctx.customerId}/payments/${upiPay.id}/void`,
        "POST",
        {
          cookie: ctx.ownerCookie,
          idempotencyKey: randomUUID(),
          body: { reason: "UPI failed / wrong entry" },
        },
      ),
      { params: Promise.resolve({ id: ctx.customerId, paymentId: upiPay.id }) },
    );
    expect(undoUpiRes.status).toBe(200);
    expect((await undoUpiRes.json()).data.balanceAfter).toBe("1000.00");

    expect((await getAccountBalance(prisma, ctx.storeId, "1000")).netBalance.toFixed(2)).toBe("0.00");
    expect((await getAccountBalance(prisma, ctx.storeId, "1010")).netBalance.toFixed(2)).toBe("0.00");
    expect((await getAccountBalance(prisma, ctx.storeId, "1200")).netBalance.toFixed(2)).toBe("1000.00");

    // AuditLog entries exist and no rows deleted
    const auditLogs = await prisma.auditLog.findMany({
      where: { storeId: ctx.storeId, action: "CUSTOMER_PAYMENT_REVERSED" },
    });
    expect(auditLogs).toHaveLength(2);
    const paymentCount = await prisma.customerPayment.count({
      where: { storeId: ctx.storeId, customerId: ctx.customerId },
    });
    expect(paymentCount).toBe(2);

    // Receivable integrity and all 7 reconciliation checks pass
    const recvIntegrity = await verifyCustomerReceivableIntegrity(ctx.storeId);
    expect(recvIntegrity.ok).toBe(true);
    expect(recvIntegrity.sumReceivables).toBe("1000.00");
    const integrity = await verifyIntegrity(ctx.storeId);
    expect(integrity.ok).toBe(true);
    expect(integrity.passedCount).toBe(7);
    expect(integrity.checks.every((c) => c.passed)).toBe(true);
  });

  it("blocks CASHIER role from reversing a customer payment (403 FORBIDDEN)", async () => {
    const ctx = await seedStoreWithCustomerSale();

    const payRes = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${ctx.customerId}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "250.00", paymentMethod: "CASH" },
      }),
      { params: Promise.resolve({ id: ctx.customerId }) },
    );
    const payId = (await payRes.json()).data.id as string;

    // Create CASHIER and log in
    const staffRes = await postStaffRoute(
      makeRequest("http://localhost:3000/api/v1/staff", "POST", {
        cookie: ctx.ownerCookie,
        body: {
          fullName: "Raju Cashier",
          username: "cashierundo",
          password: "CashierPassword1",
          role: "CASHIER",
        },
      }),
    );
    expect(staffRes.status).toBe(201);

    const loginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashierundo", password: "CashierPassword1" },
      }),
    );
    expect(loginRes.status).toBe(200);
    const cashierCookie = extractSessionCookie(loginRes);

    const voidRes = await postVoidCustomerPaymentRoute(
      makeRequest(
        `http://localhost:3000/api/v1/customers/${ctx.customerId}/payments/${payId}/void`,
        "POST",
        {
          cookie: cashierCookie,
          idempotencyKey: randomUUID(),
          body: { reason: "Unauthorized attempt" },
        },
      ),
      { params: Promise.resolve({ id: ctx.customerId, paymentId: payId }) },
    );
    expect(voidRes.status).toBe(403);
  });
});
