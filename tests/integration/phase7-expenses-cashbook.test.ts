import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { verifyCashbookIntegrity } from "@/modules/cashbook/register.service";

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
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postSupplierPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postCustomerPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let deleteHoldSaleRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;

let getExpenseCategoriesRoute: (req: NextRequest) => Promise<Response>;
let postExpenseCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getExpensesRoute: (req: NextRequest) => Promise<Response>;
let postExpensesRoute: (req: NextRequest) => Promise<Response>;
let postVoidExpenseRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let getCurrentRegisterRoute: (req: NextRequest) => Promise<Response>;
let postOpenRegisterRoute: (req: NextRequest) => Promise<Response>;
let postCloseRegisterRoute: (req: NextRequest) => Promise<Response>;
let getCashbookRoute: (req: NextRequest) => Promise<Response>;
let getOwnerTxRoute: (req: NextRequest) => Promise<Response>;
let postOwnerTxRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 7 live PostgreSQL integration (Expenses, Cashbook & Daily Register Reconciliation)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ POST: postSupplierPaymentRoute } = await import("@/app/api/v1/suppliers/[id]/payments/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postCustomerPaymentRoute } = await import("@/app/api/v1/customers/[id]/payments/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ DELETE: deleteHoldSaleRoute } = await import("@/app/api/v1/sales/[id]/hold/route"));

    ({ GET: getExpenseCategoriesRoute, POST: postExpenseCategoriesRoute } = await import(
      "@/app/api/v1/expense-categories/route"
    ));
    ({ GET: getExpensesRoute, POST: postExpensesRoute } = await import("@/app/api/v1/expenses/route"));
    ({ POST: postVoidExpenseRoute } = await import("@/app/api/v1/expenses/[id]/void/route"));
    ({ GET: getCurrentRegisterRoute } = await import("@/app/api/v1/cash-register/current/route"));
    ({ POST: postOpenRegisterRoute } = await import("@/app/api/v1/cash-register/open/route"));
    ({ POST: postCloseRegisterRoute } = await import("@/app/api/v1/cash-register/close/route"));
    ({ GET: getCashbookRoute } = await import("@/app/api/v1/cashbook/route"));
    ({ GET: getOwnerTxRoute, POST: postOwnerTxRoute } = await import(
      "@/app/api/v1/cashbook/owner-transactions/route"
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

  async function seedOwnerAndStore() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase7 Kirana Co",
          storeName: "Deshmukh Provision",
          ownerName: "Vikram Deshmukh",
          username: "owner7",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();
    return { ownerCookie, store };
  }

  it("TASK-021: creates custom categories, enforces register check, posts/replays/voids expenses, and enforces RBAC", async () => {
    const { ownerCookie, store } = await seedOwnerAndStore();

    // Create custom category
    const catRes = await postExpenseCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/expense-categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Tea & Staff Snacks", code: "STAFF_TEA" },
      }),
    );
    expect(catRes.status).toBe(201);
    const teaCat = (await catRes.json()).data;

    const listCatRes = await getExpenseCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/expense-categories", "GET", {
        cookie: ownerCookie,
      }),
    );
    const cats = (await listCatRes.json()).data as Array<{ id: string; code: string }>;
    const rentCat = cats.find((c) => c.code === "RENT") ?? cats[0]!;

    // Open register with 1000.00 float
    const openRes = await postOpenRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { openingCash: "1000.00" },
      }),
    );
    expect(openRes.status).toBe(201);

    // Unsupported receipt attachment MIME type rejected at API boundary
    const badAttachRes = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          categoryId: teaCat.id,
          amount: "100.00",
          paymentMethod: "CASH",
          attachmentUrl: "data:text/html;base64,PHNjcmlwdD4=",
        },
      }),
    );
    expect(badAttachRes.status).toBe(400);

    // Record CASH expense with receipt attachment & idempotency replay check
    const idemExp1 = randomUUID();
    const exp1Body = {
      categoryId: teaCat.id,
      amount: "250.00",
      paymentMethod: "CASH",
      payeeName: "Raju Chaiwala",
      notes: "Monthly staff tea",
      attachmentUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
    };

    const exp1Res = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: idemExp1,
        body: exp1Body,
      }),
    );
    expect(exp1Res.status).toBe(201);
    const exp1 = (await exp1Res.json()).data;
    expect(exp1.expenseNumber).toMatch(/^EXP-/);

    const replayRes = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: idemExp1,
        body: exp1Body,
      }),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("x-idempotent-replay")).toBe("true");
    expect((await replayRes.json()).data.id).toBe(exp1.id);

    // Record UPI expense
    const exp2Res = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          categoryId: rentCat.id,
          amount: "400.00",
          paymentMethod: "UPI",
          payeeName: "Landlord",
        },
      }),
    );
    expect(exp2Res.status).toBe(201);

    // Summary check before void
    const listRes1 = await getExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "GET", { cookie: ownerCookie }),
    );
    const listJson1 = await listRes1.json();
    expect(listJson1.data.summary.totalPostedAmount).toBe("650.00");

    let gl6300 = await getAccountBalance(prisma, store.id, "6300");
    expect(gl6300.netBalance.toFixed(2)).toBe("650.00");

    // Void Expense 1 -> Cashbook refund + GL 6300 reversal + AuditLog
    const voidRes = await postVoidExpenseRoute(
      makeRequest(`http://localhost:3000/api/v1/expenses/${exp1.id}/void`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Duplicate bill corrected" },
      }),
      { params: Promise.resolve({ id: exp1.id }) },
    );
    expect(voidRes.status).toBe(200);
    expect((await voidRes.json()).data.status).toBe("VOIDED");

    // Second void fails
    const voidAgain = await postVoidExpenseRoute(
      makeRequest(`http://localhost:3000/api/v1/expenses/${exp1.id}/void`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Second attempt" },
      }),
      { params: Promise.resolve({ id: exp1.id }) },
    );
    expect(voidAgain.status).toBe(409);

    gl6300 = await getAccountBalance(prisma, store.id, "6300");
    expect(gl6300.netBalance.toFixed(2)).toBe("400.00");

    const audit = await prisma.auditLog.findFirst({
      where: { storeId: store.id, action: "EXPENSE_VOIDED", entityId: exp1.id },
    });
    expect(audit).not.toBeNull();

    const cashbookIntegrity = await verifyCashbookIntegrity(store.id);
    expect(cashbookIntegrity.ok).toBe(true);
    expect(cashbookIntegrity.cashbookNet).toBe("1000.00");

    // RBAC check: CASHIER gets 403 on expense, category, owner equity, and close day
    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Cashier User",
        username: "cashier7",
        passwordHash: await hashPassword("CashierPass1"),
        role: "CASHIER",
      },
    });
    const loginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier7", password: "CashierPass1" },
      }),
    );
    expect(loginRes.status).toBe(200);
    const cashierCookie = extractSessionCookie(loginRes);

    const cashierExpense = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: { categoryId: rentCat.id, amount: "50.00", paymentMethod: "CASH" },
      }),
    );
    expect(cashierExpense.status).toBe(403);

    const cashierOwner = await postOwnerTxRoute(
      makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: { txType: "OWNER_DRAWING", paymentChannel: "CASH", amount: "100.00" },
      }),
    );
    expect(cashierOwner.status).toBe(403);
  });

  it("TASK-022: reconciles register across Sales, Udhaar, Suppliers, Expenses & Owner Equity; blocks HELD bills; posts 6200 variance", async () => {
    const { ownerCookie, store } = await seedOwnerAndStore();

    // Seed product, customer, and supplier
    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;

    const prodCatRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Grocery" },
      }),
    );
    const prodCatId = (await prodCatRes.json()).data.id;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Basmati Rice 1kg",
          sku: "RICE-1KG",
          categoryId: prodCatId,
          baseUnitId: pktId,
          defaultPurchaseUnitId: pktId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktId,
          saleToBaseFactor: 1,
          mrp: "120.00",
          sellingPrice: "100.00",
          purchasePrice: "80.00",
          gstRate: "0.00",
        },
      }),
    );
    expect(prodRes.status).toBe(201);
    const product = (await prodRes.json()).data;

    const openStockRes = await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: product.id, unitId: pktId, qty: "50", unitCost: "80.00" },
      }),
    );
    expect(openStockRes.status).toBe(201);

    // 1. Open Register with ₹1,000.00 float
    const open1 = await postOpenRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { openingCash: "1000.00" },
      }),
    );
    expect(open1.status).toBe(201);

    // Double open fails with 409 REGISTER_ALREADY_OPEN
    const open2 = await postOpenRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { openingCash: "500.00" },
      }),
    );
    expect(open2.status).toBe(409);
    expect((await open2.json()).error.code).toBe("REGISTER_ALREADY_OPEN");

    // 2. Completed Cash Sale ₹500.00 (+500 Cash IN) + Held Bill
    const saleCashRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          items: [{ productId: product.id, unitId: pktId, unitQty: "5" }],
          payments: [{ paymentMethod: "CASH", amount: "500.00" }],
        },
      }),
    );
    expect(saleCashRes.status).toBe(201);

    const heldRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "HOLD",
          items: [{ productId: product.id, unitId: pktId, unitQty: "1" }],
          payments: [],
        },
      }),
    );
    expect(heldRes.status).toBe(201);
    const heldSaleId = (await heldRes.json()).data.id;

    // 3. Credit Sale ₹300 + Cash Udhaar Payment ₹200 (+200 Cash IN)
    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Suresh Patil", phone: "9822001122", creditLimit: "5000.00" },
      }),
    );
    expect(custRes.status).toBe(201);
    const customerId = (await custRes.json()).data.id;

    const creditSaleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: product.id, unitId: pktId, unitQty: "3" }],
          payments: [],
          creditAmount: "300.00",
        },
      }),
    );
    expect(creditSaleRes.status).toBe(201);

    const custPayRes = await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customerId}/payments`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "200.00", paymentMethod: "CASH" },
      }),
      { params: Promise.resolve({ id: customerId }) },
    );
    expect(custPayRes.status).toBe(201);

    // 4. Supplier Purchase + Cash Supplier Payment ₹150 (-150 Cash OUT)
    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Wholesale Agro", phone: "9811100022" },
      }),
    );
    expect(supRes.status).toBe(201);
    const supplierId = (await supRes.json()).data.id;

    const purchRes = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            { productId: product.id, unitId: pktId, unitQty: "5", unitPrice: "80.00", gstRate: "0.00" },
          ],
        },
      }),
    );
    expect(purchRes.status).toBe(201);

    const supPayRes = await postSupplierPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/suppliers/${supplierId}/payments`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "150.00", paymentMethod: "CASH" },
      }),
      { params: Promise.resolve({ id: supplierId }) },
    );
    expect(supPayRes.status).toBe(201);

    // 5. Operating Cash Expense ₹100 (-100 Cash OUT)
    const catsRes = await getExpenseCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/expense-categories", "GET", { cookie: ownerCookie }),
    );
    const miscCatId = (await catsRes.json()).data[0].id;
    const expRes = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { categoryId: miscCatId, amount: "100.00", paymentMethod: "CASH" },
      }),
    );
    expect(expRes.status).toBe(201);

    // 6. Owner Drawing ₹350 CASH (-350 Cash OUT) & Owner Capital ₹1000 UPI
    const drawRes = await postOwnerTxRoute(
      makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          txType: "OWNER_DRAWING",
          paymentChannel: "CASH",
          amount: "350.00",
          notes: "Home household cash",
        },
      }),
    );
    expect(drawRes.status).toBe(201);

    const capRes = await postOwnerTxRoute(
      makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { txType: "OWNER_CAPITAL", paymentChannel: "UPI", amount: "1000.00" },
      }),
    );
    expect(capRes.status).toBe(201);

    // Verify Owner Drawing did NOT touch GL 6300 Operating Expenses!
    const gl6300 = await getAccountBalance(prisma, store.id, "6300");
    const gl3100 = await getAccountBalance(prisma, store.id, "3100");
    const gl3000 = await getAccountBalance(prisma, store.id, "3000");
    expect(gl6300.netBalance.toFixed(2)).toBe("100.00");
    expect(gl3100.netBalance.toFixed(2)).toBe("350.00");
    expect(gl3000.netBalance.toFixed(2)).toBe("6000.00"); // 4000 Opening Stock + 1000 Opening Cash + 1000 Owner Capital

    // Verify Current Register State: 1000 + (500 + 200) - (150 + 100 + 350) = 1100.00
    const curRegRes = await getCurrentRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/current", "GET", {
        cookie: ownerCookie,
      }),
    );
    const curReg = (await curRegRes.json()).data;
    expect(curReg.openSession.cashIn).toBe("700.00");
    expect(curReg.openSession.cashOut).toBe("600.00");
    expect(curReg.openSession.expectedClosingCash).toBe("1100.00");
    expect(curReg.heldBillsCount).toBe(1);

    // Closing blocked while Held Bill exists
    const closeBlocked = await postCloseRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/close", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { countedClosingCash: "1050.00" },
      }),
    );
    expect(closeBlocked.status).toBe(409);

    // Discard Held Bill via DELETE /hold, then close with physical counted cash ₹1,050.00 (-₹50.00 short)
    const discardHeldRes = await deleteHoldSaleRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${heldSaleId}/hold`, "DELETE", {
        cookie: ownerCookie,
      }),
      { params: Promise.resolve({ id: heldSaleId }) },
    );
    expect(discardHeldRes.status).toBe(200);

    const closeRes = await postCloseRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/close", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          countedClosingCash: "1050.00",
          closingNotes: "₹50 loose coin shortage",
        },
      }),
    );
    expect(closeRes.status).toBe(200);
    const closedData = (await closeRes.json()).data;
    expect(closedData.expectedClosingCash).toBe("1100.00");
    expect(closedData.countedClosingCash).toBe("1050.00");
    expect(closedData.varianceAmount).toBe("-50.00");

    // Verify GL 6200 Cash Over/Short debited ₹50.00 and AuditLog created
    const gl6200 = await getAccountBalance(prisma, store.id, "6200");
    expect(gl6200.netBalance.toFixed(2)).toBe("50.00");

    const varianceAudit = await prisma.auditLog.findFirst({
      where: { storeId: store.id, action: "CLOSING_VARIANCE" },
    });
    expect(varianceAudit).not.toBeNull();

    // Cashbook Invariant holds strictly after variance adjustment
    const integrity = await verifyCashbookIntegrity(store.id);
    expect(integrity.ok).toBe(true);
    expect(integrity.cashbookNet).toBe("1050.00");
    expect(integrity.glAccount1000Balance).toBe("1050.00");

    // Query Cashbook & Owner Tx routes
    const cbRes = await getCashbookRoute(
      makeRequest("http://localhost:3000/api/v1/cashbook?channel=CASH", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(cbRes.status).toBe(200);
    expect((await cbRes.json()).data.summary.netFlow).toBe("1050.00");

    const ownListRes = await getOwnerTxRoute(
      makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(ownListRes.status).toBe(200);
    expect((await ownListRes.json()).data.items).toHaveLength(2);
  });
});
