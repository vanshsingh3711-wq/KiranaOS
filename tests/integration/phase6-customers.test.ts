import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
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
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;

let getCustomersRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let getCustomerByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let patchCustomerByIdRoute: (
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

describe("Phase 6 live PostgreSQL integration (Customer Profiles, Udhaar Ageing, Repayments & Statements)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));

    ({ GET: getCustomersRoute, POST: postCustomersRoute } = await import(
      "@/app/api/v1/customers/route"
    ));
    ({ GET: getCustomerByIdRoute, PATCH: patchCustomerByIdRoute } = await import(
      "@/app/api/v1/customers/[id]/route"
    ));
    ({ GET: getCustomerLedgerRoute } = await import("@/app/api/v1/customers/[id]/ledger/route"));
    ({ POST: postCustomerPaymentRoute } = await import(
      "@/app/api/v1/customers/[id]/payments/route"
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

  async function seedStoreAndProduct() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase6 Kirana Co",
          storeName: "Patel Superstore",
          ownerName: "Harish Patel",
          username: "owner6",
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
        body: { name: "Staples & Oil" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;

    // 1 Packet = ₹100.00 (0% GST)
    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Fortune Sunflower Oil 1L",
          sku: "OIL-1L",
          categoryId: catId,
          baseUnitId: pktId,
          defaultPurchaseUnitId: pktId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktId,
          saleToBaseFactor: 1,
          purchasePrice: "85.00",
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
          qty: "50",
          unitCost: "85.00",
        },
      }),
    );

    return { storeId: store.id, ownerCookie, pktId, product };
  }

  it("collects partial & full Udhaar repayments (₹1,000 sale -> ₹400 Cash + ₹600 UPI) with zero Revenue double-counting", async () => {
    const ctx = await seedStoreAndProduct();

    // Phone optional customer creation
    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Mohan Rao",
          paymentTermsDays: 15,
        },
      }),
    );
    expect(custRes.status).toBe(201);
    const customer = (await custRes.json()).data;
    expect(customer.phone).toBeNull();

    // Execute ₹1,000 credit sale (10 packets @ ₹100)
    const saleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: customer.id,
          items: [{ productId: ctx.product.id, unitId: ctx.pktId, unitQty: "10" }],
          payments: [],
          creditAmount: "1000.00",
        },
      }),
    );
    expect(saleRes.status).toBe(201);
    const sale = (await saleRes.json()).data;
    expect(sale.customerBalanceAfter).toBe("1000.00");

    // Payment 1: ₹400 Cash (with Idempotency replay check)
    const pay1Key = randomUUID();
    const pay1Body = {
      saleId: sale.id,
      amount: "400.00",
      paymentMethod: "CASH",
      notes: "Day 1 partial cash",
    };

    const pay1Res = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: pay1Key,
        body: pay1Body,
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(pay1Res.status).toBe(201);
    expect((await pay1Res.json()).data.balanceAfter).toBe("600.00");

    const pay1Replay = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: pay1Key,
        body: pay1Body,
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(pay1Replay.headers.get("X-Idempotent-Replay")).toBe("true");

    // Payment 2: ₹600 UPI -> settles balance to ₹0.00
    const pay2Res = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          amount: "600.00",
          paymentMethod: "UPI",
          referenceNumber: "UTR778899",
          notes: "Day 2 full UPI settlement",
        },
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(pay2Res.status).toBe(201);
    expect((await pay2Res.json()).data.balanceAfter).toBe("0.00");

    // Attempting overpayment rejected with 422 NEGATIVE_BALANCE_NOT_ALLOWED
    const overpayRes = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}/payments`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "10.00", paymentMethod: "CASH" },
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(overpayRes.status).toBe(422);

    // Critical Accounting Check: Sales Revenue strictly stays ₹1,000.00 (no double-counting!)
    const rev = await getAccountBalance(prisma, ctx.storeId, "4000");
    const cash = await getAccountBalance(prisma, ctx.storeId, "1000");
    const bank = await getAccountBalance(prisma, ctx.storeId, "1010");
    expect(rev.netBalance.toFixed(2)).toBe("1000.00");
    expect(cash.netBalance.toFixed(2)).toBe("400.00");
    expect(bank.netBalance.toFixed(2)).toBe("600.00");

    const arCheck = await verifyCustomerReceivableIntegrity(ctx.storeId);
    expect(arCheck.ok).toBe(true);
    expect(arCheck.sumReceivables).toBe("0.00");
  });

  it("audits credit limit edits, computes overdue ageing accurately, and exports CSV statements", async () => {
    const ctx = await seedStoreAndProduct();

    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Suresh Verma",
          phone: "9899001122",
          creditLimit: "2000.00",
          paymentTermsDays: 10,
        },
      }),
    );
    const customer = (await custRes.json()).data;

    // Update creditLimit to 5000.00 -> must emit AuditLog(CREDIT_LIMIT_CHANGED)
    const patchRes = await patchCustomerByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}`, "PATCH", {
        cookie: ctx.ownerCookie,
        body: {
          name: "Suresh Verma",
          phone: "9899001122",
          creditLimit: "5000.00",
          paymentTermsDays: 10,
        },
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(patchRes.status).toBe(200);

    const limitAudit = await prisma.auditLog.findFirst({
      where: {
        storeId: ctx.storeId,
        action: "CREDIT_LIMIT_CHANGED",
        entityId: customer.id,
      },
    });
    expect(limitAudit).not.toBeNull();
    expect((limitAudit?.beforeJson as { creditLimit?: string })?.creditLimit).toBe("2000.00");
    expect((limitAudit?.afterJson as { creditLimit?: string })?.creditLimit).toBe("5000.00");

    // Execute credit sale ₹500 and backdate its dueDate by 40 days to test overdue ageing & filter
    const saleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: customer.id,
          items: [{ productId: ctx.product.id, unitId: ctx.pktId, unitQty: "5" }],
          payments: [],
          creditAmount: "500.00",
        },
      }),
    );
    const saleId = (await saleRes.json()).data.id as string;

    const fortyDaysAgo = new Date();
    fortyDaysAgo.setUTCDate(fortyDaysAgo.getUTCDate() - 40);
    await prisma.sale.update({
      where: { id: saleId },
      data: { dueDate: fortyDaysAgo },
    });

    const overdueListRes = await getCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers?overdueOnly=true", "GET", {
        cookie: ctx.ownerCookie,
      }),
    );
    const overdueList = (await overdueListRes.json()).data;
    expect(overdueList.items).toHaveLength(1);
    expect(overdueList.items[0].id).toBe(customer.id);
    expect(overdueList.items[0].overdueAmount).toBe("500.00");

    const detailRes = await getCustomerByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    const detail = (await detailRes.json()).data;
    expect(detail.ageing.bucket31to60).toBe("500.00");
    expect(detail.reminderText).toContain("Suresh Verma");
    expect(detail.reminderText).toContain("500.00");

    const csvRes = await getCustomerLedgerRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customer.id}/ledger?format=csv`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: customer.id }) },
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("CREDIT_SALE_DEBIT");
    expect(csvText).toContain("500.00");
  });
});
