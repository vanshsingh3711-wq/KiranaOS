import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getAccountBalance } from "@/modules/accounting/accounting.service";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { verifyCustomerReceivableIntegrity } from "@/modules/customers/customer.service";
import { verifyInventoryIntegrity } from "@/modules/inventory/inventory.queries";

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
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postCompleteHeldRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let deleteHoldRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postVoidSaleRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSalesReturnRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 5 live PostgreSQL integration (POS Checkout, Held Bills, Udhaar Limits, Voids, Returns & Exchange)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postCompleteHeldRoute } = await import("@/app/api/v1/sales/[id]/complete/route"));
    ({ DELETE: deleteHoldRoute } = await import("@/app/api/v1/sales/[id]/hold/route"));
    ({ POST: postVoidSaleRoute } = await import("@/app/api/v1/sales/[id]/void/route"));
    ({ POST: postSalesReturnRoute } = await import("@/app/api/v1/sales-returns/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  async function seedPosContext() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Laxmi Kirana Stores",
          storeName: "Laxmi Supermart",
          ownerName: "Suresh Sharma",
          username: "owner5",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    await prisma.store.update({
      where: { id: store.id },
      data: { gstRegistrationType: "REGULAR" },
    });

    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Cashier Sunil",
        username: "cashier5",
        passwordHash: await hashPassword("CashierPassword1"),
        role: "CASHIER",
        maxDiscountPct: 5,
      },
    });
    const loginCashier = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier5", password: "CashierPassword1" },
      }),
    );
    const cashierCookie = extractSessionCookie(loginCashier);

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Snacks & Beverages" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pcsId = units.find((u) => u.code === "pcs")!.id;
    const ctnId = units.find((u) => u.code === "ctn")!.id;

    // Maggi: 5% GST INCLUSIVE, MRP ₹14.00, Selling ₹21.00 (easy 5% split: 21 / 1.05 = 20.00 taxable + 1.00 tax)
    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Maggi Family Pack",
          sku: "MAG-FAM",
          categoryId: catId,
          baseUnitId: pcsId,
          defaultPurchaseUnitId: ctnId,
          purchaseToBaseFactor: 24,
          defaultSaleUnitId: pcsId,
          saleToBaseFactor: 1,
          purchasePrice: "240.00",
          mrp: "21.00",
          sellingPrice: "21.00",
          taxMode: "INCLUSIVE",
          gstRate: "5.00",
        },
      }),
    );
    const product = (await prodRes.json()).data;

    // Opening stock: 2 Cartons (48 pcs) @ ₹240/ctn => ₹10.00/pc WAC, Asset ₹480.00
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: product.id,
          unitId: ctnId,
          qty: "2",
          unitCost: "240.00",
        },
      }),
    );

    return {
      storeId: store.id,
      ownerCookie,
      cashierCookie,
      pcsId,
      product,
    };
  }

  it("executes walk-in cash sale atomically with idempotent replay, GST output separation, COGS & GL balance", async () => {
    const ctx = await seedPosContext();

    // 3 pcs @ ₹21.00 INCLUSIVE 5% => GrandTotal 63.00 = Taxable 60.00 + Tax 3.00; COGS = 3 * 10 = 30.00
    const saleKey = randomUUID();
    const salePayload = {
      action: "COMPLETE",
      customerId: null,
      items: [
        {
          productId: ctx.product.id,
          unitId: ctx.pcsId,
          unitQty: "3",
        },
      ],
      payments: [{ paymentMethod: "CASH", amount: "63.00" }],
    };

    const res1 = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: saleKey,
        body: salePayload,
      }),
    );
    expect(res1.status).toBe(201);
    const sale1 = (await res1.json()).data;
    expect(sale1.invoiceNumber).toMatch(/^INV-/);
    expect(sale1.taxableAmount).toBe("60.00");
    expect(sale1.taxAmount).toBe("3.00");
    expect(sale1.grandTotal).toBe("63.00");
    expect(sale1.totalCogs).toBe("30.00");

    // Replay with same Idempotency-Key -> zero double deduction
    const resReplay = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: saleKey,
        body: salePayload,
      }),
    );
    expect(resReplay.status).toBe(201);
    expect(resReplay.headers.get("X-Idempotent-Replay")).toBe("true");

    const revenue = await getAccountBalance(prisma, ctx.storeId, "4000");
    const gstOut = await getAccountBalance(prisma, ctx.storeId, "2100");
    const cogs = await getAccountBalance(prisma, ctx.storeId, "5000");
    const cash = await getAccountBalance(prisma, ctx.storeId, "1000");
    expect(revenue.netBalance.toFixed(2)).toBe("60.00");
    expect(gstOut.netBalance.toFixed(2)).toBe("3.00");
    expect(cogs.netBalance.toFixed(2)).toBe("30.00");
    expect(cash.netBalance.toFixed(2)).toBe("63.00");

    const invCheck = await verifyInventoryIntegrity(prisma, ctx.storeId);
    expect(invCheck.ok).toBe(true);
    expect(invCheck.totals.sumInventoryAsset).toBe("450.00");
  });

  it("handles HELD bills without stock deduction, resume completion, split Cash+UPI+Udhaar, and credit limit override RBAC", async () => {
    const ctx = await seedPosContext();

    // Customer Ramesh with ₹50.00 opening Udhaar and ₹100.00 credit limit
    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Ramesh Patel",
          phone: "9811122233",
          creditLimit: "100.00",
          openingBalance: "50.00",
        },
      }),
    );
    expect(custRes.status).toBe(201);
    const customerId = (await custRes.json()).data.id as string;

    // Hold a 4-pc bill (₹84.00) -> stock MUST remain 48.000
    const holdRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "HOLD",
          customerId,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "4" }],
        },
      }),
    );
    expect(holdRes.status).toBe(201);
    const heldId = (await holdRes.json()).data.id as string;

    const balWhileHeld = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { productId: ctx.product.id },
    });
    expect(balWhileHeld.onHandQty.toFixed(3)).toBe("48.000");

    // Create another draft and discard via DELETE /hold
    const hold2Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "HOLD",
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "1" }],
        },
      }),
    );
    const held2Id = (await hold2Res.json()).data.id as string;
    const discardRes = await deleteHoldRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${held2Id}/hold`, "DELETE", {
        cookie: ctx.cashierCookie,
      }),
      { params: Promise.resolve({ id: held2Id }) },
    );
    expect(discardRes.status).toBe(200);

    // Resume first held bill and pay Split: ₹34 Cash + ₹10 UPI + ₹40 Udhaar (customer balance 50 -> 90, <= 100 limit)
    const resumeRes = await postCompleteHeldRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${heldId}/complete`, "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          payments: [
            { paymentMethod: "CASH", amount: "34.00" },
            { paymentMethod: "UPI", amount: "10.00", referenceNumber: "UTR001" },
          ],
          creditAmount: "40.00",
        },
      }),
      { params: Promise.resolve({ id: heldId }) },
    );
    expect(resumeRes.status).toBe(200);
    const completedHeld = (await resumeRes.json()).data;
    expect(completedHeld.customerBalanceAfter).toBe("90.00");

    // Exceed limit attempt (₹21 Udhaar => ₹111 > ₹100) rejected with 422 CREDIT_LIMIT_EXCEEDED
    const limitFail = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "1" }],
          payments: [],
          creditAmount: "21.00",
        },
      }),
    );
    expect(limitFail.status).toBe(422);
    expect((await limitFail.json()).error.code).toBe("CREDIT_LIMIT_EXCEEDED");

    // Cashier cannot override credit limit (403)
    const cashierOverrideFail = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          overrideCreditLimit: true,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "1" }],
          payments: [],
          creditAmount: "21.00",
        },
      }),
    );
    expect(cashierOverrideFail.status).toBe(403);

    // Owner overrides credit limit -> succeeds 201 and audits CREDIT_OVERRIDE
    const ownerOverride = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          overrideCreditLimit: true,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "1" }],
          payments: [],
          creditAmount: "21.00",
        },
      }),
    );
    expect(ownerOverride.status).toBe(201);
    expect((await ownerOverride.json()).data.customerBalanceAfter).toBe("111.00");

    const invCheck = await verifyInventoryIntegrity(prisma, ctx.storeId);
    const arCheck = await verifyCustomerReceivableIntegrity(ctx.storeId);
    expect(invCheck.ok).toBe(true);
    expect(arCheck.ok).toBe(true);
    expect(arCheck.sumReceivables).toBe("111.00");
  });

  it("enforces Void RBAC + compensating reversals, partial Sales Returns with frozen WAC COGS, and Exchange credit linkage", async () => {
    const ctx = await seedPosContext();

    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Kavita Joshi" },
      }),
    );
    const customerId = (await custRes.json()).data.id as string;

    // Sale 1: 4 pcs split ₹44 Cash + ₹40 Udhaar (total ₹84)
    const s1Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "4" }],
          payments: [{ paymentMethod: "CASH", amount: "44.00" }],
          creditAmount: "40.00",
        },
      }),
    );
    const s1 = (await s1Res.json()).data;

    // Cashier blocked from voiding (403)
    const cashierVoidFail = await postVoidSaleRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${s1.id}/void`, "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Unauthorized void" },
      }),
      { params: Promise.resolve({ id: s1.id }) },
    );
    expect(cashierVoidFail.status).toBe(403);

    // Owner voids Sale 1 -> stock returns to 48.000, AR goes back to 0.00
    const voidRes = await postVoidSaleRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${s1.id}/void`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Customer cancelled at counter" },
      }),
      { params: Promise.resolve({ id: s1.id }) },
    );
    expect(voidRes.status).toBe(200);
    expect((await voidRes.json()).data.status).toBe("CANCELLED");

    // Sale 2: 3 pcs Cash (₹63.00) -> Return 2 pcs CASH (₹42.00) -> Return 1 pc EXCHANGE_CREDIT (not valid walk-in, then test registered Exchange!)
    const s2Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "3" }],
          payments: [{ paymentMethod: "CASH", amount: "63.00" }],
        },
      }),
    );
    const s2 = (await s2Res.json()).data;
    const s2ItemId = s2.items[0].id as string;

    // Partial return of 2 pcs CASH
    const retCash = await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: s2.id,
          refundMode: "CASH",
          reason: "2 packs damaged outer wrapper",
          items: [{ saleItemId: s2ItemId, qty: "2" }],
        },
      }),
    );
    expect(retCash.status).toBe(201);
    const retCashData = (await retCash.json()).data;
    expect(retCashData.saleStatusAfter).toBe("PARTIALLY_RETURNED");
    expect(retCashData.totalRefundAmount).toBe("42.00");
    expect(retCashData.totalCogsReversed).toBe("20.00");

    // Over-return 2 more when only 1 left -> 422 RETURN_QTY_EXCEEDED
    const overRet = await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: s2.id,
          refundMode: "CASH",
          reason: "Too many",
          items: [{ saleItemId: s2ItemId, qty: "2" }],
        },
      }),
    );
    expect(overRet.status).toBe(422);
    expect((await overRet.json()).error.code).toBe("RETURN_QTY_EXCEEDED");

    // Exchange remaining 1 pc via EXCHANGE_CREDIT (credits ₹21.00 to Kavita's account), then link replacement Sale
    const retExch = await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: s2.id,
          refundMode: "EXCHANGE_CREDIT",
          reason: "Exchange for fresh pack",
          items: [{ saleItemId: s2ItemId, qty: "1" }],
        },
      }),
    );
    expect(retExch.status).toBe(201);
    const retExchData = (await retExch.json()).data;
    expect(retExchData.saleStatusAfter).toBe("RETURNED");
    expect(retExchData.customerBalanceAfter).toBe("-21.00");

    // Replacement Sale linked via exchangeForReturnId: customer buys 1 replacement pack using ₹21 credit -> balance returns to ₹0.00!
    const replRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          exchangeForReturnId: retExchData.id,
          items: [{ productId: ctx.product.id, unitId: ctx.pcsId, unitQty: "1" }],
          payments: [],
          creditAmount: "21.00",
        },
      }),
    );
    expect(replRes.status).toBe(201);
    expect((await replRes.json()).data.customerBalanceAfter).toBe("0.00");

    // Final invariant verification across Inventory, Customer AR, and GL Trial Balance
    const invCheck = await verifyInventoryIntegrity(prisma, ctx.storeId);
    const arCheck = await verifyCustomerReceivableIntegrity(ctx.storeId);
    expect(invCheck.ok).toBe(true);
    expect(arCheck.ok).toBe(true);
    expect(invCheck.totals.sumInventoryAsset).toBe("470.00"); // 48 started - 1 net replacement sold = 47 pcs @ ₹10
    expect(arCheck.sumReceivables).toBe("0.00");
  });
});
