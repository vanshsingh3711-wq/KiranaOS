import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/modules/auth/password";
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
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postLoginRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postAdjustmentRoute: (req: NextRequest) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postPurchaseReturnsRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postCustomerPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSalesReturnRoute: (req: NextRequest) => Promise<Response>;
let getExpenseCategoriesRoute: (req: NextRequest) => Promise<Response>;
let postExpensesRoute: (req: NextRequest) => Promise<Response>;
let postVoidExpenseRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postOpenRegisterRoute: (req: NextRequest) => Promise<Response>;
let postCloseRegisterRoute: (req: NextRequest) => Promise<Response>;
let postOwnerTxRoute: (req: NextRequest) => Promise<Response>;
let getPnlRoute: (req: NextRequest) => Promise<Response>;
let getReconciliationRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 8 live PostgreSQL financial simulation (Management P&L & 7/7 Integrity Verification)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postAdjustmentRoute } = await import("@/app/api/v1/inventory/adjustments/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ POST: postPurchaseReturnsRoute } = await import("@/app/api/v1/purchase-returns/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postCustomerPaymentRoute } = await import("@/app/api/v1/customers/[id]/payments/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSalesReturnRoute } = await import("@/app/api/v1/sales-returns/route"));
    ({ GET: getExpenseCategoriesRoute } = await import("@/app/api/v1/expense-categories/route"));
    ({ POST: postExpensesRoute } = await import("@/app/api/v1/expenses/route"));
    ({ POST: postVoidExpenseRoute } = await import("@/app/api/v1/expenses/[id]/void/route"));
    ({ POST: postOpenRegisterRoute } = await import("@/app/api/v1/cash-register/open/route"));
    ({ POST: postCloseRegisterRoute } = await import("@/app/api/v1/cash-register/close/route"));
    ({ POST: postOwnerTxRoute } = await import("@/app/api/v1/cashbook/owner-transactions/route"));
    ({ GET: getPnlRoute } = await import("@/app/api/v1/reports/pnl/route"));
    ({ GET: getReconciliationRoute } = await import("@/app/api/v1/finance/reconciliation/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("produces exact Management P&L figures and passes 7/7 integrity invariants across full shop lifecycle", async () => {
    // 0. Bootstrap Owner + enable REGULAR GST mode so Input GST (1400) & Output GST (2100) are tracked separately
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase8 Stores Pvt Ltd",
          storeName: "Kulkarni Kirana",
          ownerName: "Anand Kulkarni",
          username: "owner8",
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

    // Seed Product: Basmati Rice 1kg (₹80 cost, ₹120 selling excl 5% GST)
    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Grains & Staples" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const pktId = ((await unitsRes.json()).data as Array<{ id: string; code: string }>).find(
      (u) => u.code === "pkt",
    )!.id;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Basmati Rice 1kg",
          sku: "BASMATI-1KG",
          categoryId: catId,
          baseUnitId: pktId,
          defaultPurchaseUnitId: pktId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktId,
          saleToBaseFactor: 1,
          purchasePrice: "80.00",
          mrp: "140.00",
          sellingPrice: "120.00",
          gstRate: "5.00",
          taxMode: "EXCLUSIVE",
          trackBatches: true,
        },
      }),
    );
    expect(prodRes.status).toBe(201);
    const product = (await prodRes.json()).data;

    // 1. Opening Stock: 50 pkt @ ₹80 = ₹4,000 Asset; Open Cash Register: ₹1,000 float
    expect(
      (
        await postOpeningStockRoute(
          makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              productId: product.id,
              unitId: pktId,
              qty: "50",
              unitCost: "80.00",
              batchNumber: "RICE-OPEN",
            },
          }),
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await postOpenRegisterRoute(
          makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { openingCash: "1000.00" },
          }),
        )
      ).status,
    ).toBe(201);

    // 2. Supplier Purchase: 20 pkt @ ₹80 + 5% GST = ₹1,680 total; paid ₹500 CASH, balance ₹1,180 AP
    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Mahalaxmi Rice Mill" },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;

    const purRes = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            {
              productId: product.id,
              unitId: pktId,
              unitQty: "20",
              unitPrice: "80.00",
              gstRate: "5.00",
              batchNumber: "RICE-DEC",
            },
          ],
          initialPayment: { amount: "500.00", paymentMethod: "CASH" },
        },
      }),
    );
    expect(purRes.status).toBe(201);
    const purchase = (await purRes.json()).data;

    // 3. Purchase Return: 5 pkt (₹400 base + ₹20 GST = ₹420) reducing payable -> ₹760 AP remaining
    expect(
      (
        await postPurchaseReturnsRoute(
          makeRequest("http://localhost:3000/api/v1/purchase-returns", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              purchaseId: purchase.id,
              settlementMode: "REDUCE_PAYABLE",
              reason: "5 damp sacks returned",
              items: [{ purchaseItemId: purchase.items[0].id, qty: "5" }],
            },
          }),
        )
      ).status,
    ).toBe(201);

    // 4. Sale 1 (Cash): 10 pkt -> Taxable ₹1,200 + GST ₹60 = ₹1,260 CASH; COGS ₹800
    expect(
      (
        await postSalesRoute(
          makeRequest("http://localhost:3000/api/v1/sales", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              action: "COMPLETE",
              items: [{ productId: product.id, unitId: pktId, unitQty: "10" }],
              payments: [{ paymentMethod: "CASH", amount: "1260.00" }],
            },
          }),
        )
      ).status,
    ).toBe(201);

    // Sale 2 (Split UPI ₹460 + Credit ₹800 = ₹1,260): Taxable ₹1,200 + GST ₹60; COGS ₹800
    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Prakash More", creditLimit: "5000.00" },
      }),
    );
    const customerId = (await custRes.json()).data.id as string;

    const sale2Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: product.id, unitId: pktId, unitQty: "10" }],
          payments: [{ paymentMethod: "UPI", amount: "460.00" }],
          creditAmount: "800.00",
        },
      }),
    );
    expect(sale2Res.status).toBe(201);
    const sale2 = (await sale2Res.json()).data;

    // 5. Partial Sales Return from Sale 2: 2 pkt CASH refund (Taxable ₹240 + GST ₹12 = ₹252 CASH; COGS reversed ₹160)
    expect(
      (
        await postSalesReturnRoute(
          makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              originalSaleId: sale2.id,
              refundMode: "CASH",
              reason: "2 pkt torn bag",
              items: [{ saleItemId: sale2.items[0].id, qty: "2" }],
            },
          }),
        )
      ).status,
    ).toBe(201);

    // 6. Customer Udhaar Repayment: ₹500 CASH (AR drops ₹800 -> ₹300; ZERO impact on Revenue!)
    expect(
      (
        await postCustomerPaymentRoute(
          makeRequest(`http://localhost:3000/api/v1/customers/${customerId}/payments`, "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { amount: "500.00", paymentMethod: "CASH" },
          }),
          { params: Promise.resolve({ id: customerId }) },
        )
      ).status,
    ).toBe(201);

    // 7. Damage Write-Off: 2 pkt @ ₹80 = ₹160 Shrinkage (6100)
    expect(
      (
        await postAdjustmentRoute(
          makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              productId: product.id,
              movementType: "DAMAGE_WRITE_OFF",
              qty: "2",
              reason: "Spilled in storeroom",
            },
          }),
        )
      ).status,
    ).toBe(201);

    // 8. Operating Expenses: ₹300 Rent (CASH) + ₹200 Electricity (UPI) + ₹150 Transport (CASH, later VOIDED)
    const expCats = (
      await (
        await getExpenseCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/expense-categories", "GET", {
            cookie: ownerCookie,
          }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const rentCatId = expCats.find((c) => c.code === "RENT")!.id;
    const elecCatId = expCats.find((c) => c.code === "ELECTRICITY")!.id;

    expect(
      (
        await postExpensesRoute(
          makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { categoryId: rentCatId, amount: "300.00", paymentMethod: "CASH" },
          }),
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await postExpensesRoute(
          makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { categoryId: elecCatId, amount: "200.00", paymentMethod: "UPI" },
          }),
        )
      ).status,
    ).toBe(201);

    const dupExpRes = await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { categoryId: rentCatId, amount: "150.00", paymentMethod: "CASH" },
      }),
    );
    const dupExpId = (await dupExpRes.json()).data.id as string;
    expect(
      (
        await postVoidExpenseRoute(
          makeRequest(`http://localhost:3000/api/v1/expenses/${dupExpId}/void`, "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { reason: "Entered twice by mistake" },
          }),
          { params: Promise.resolve({ id: dupExpId }) },
        )
      ).status,
    ).toBe(200);

    // 9. Owner Equity: ₹600 Drawing (CASH -> must NOT reduce profit!) + ₹1,000 Capital (UPI)
    expect(
      (
        await postOwnerTxRoute(
          makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { txType: "OWNER_DRAWING", paymentChannel: "CASH", amount: "600.00" },
          }),
        )
      ).status,
    ).toBe(201);

    expect(
      (
        await postOwnerTxRoute(
          makeRequest("http://localhost:3000/api/v1/cashbook/owner-transactions", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { txType: "OWNER_CAPITAL", paymentChannel: "UPI", amount: "1000.00" },
          }),
        )
      ).status,
    ).toBe(201);

    // 10. Day Close with ₹50.00 Cash Shortage variance
    // Expected Cash = 1000 + (1260 + 500 + 150) - (500 + 252 + 300 + 150 + 600) = 1108.00
    // Counted = 1058.00 => Cash Over/Short (6200) = 50.00
    const closeRes = await postCloseRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/close", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { countedClosingCash: "1058.00", closingNotes: "₹50 missing" },
      }),
    );
    expect(closeRes.status).toBe(200);
    expect((await closeRes.json()).data.varianceAmount).toBe("-50.00");

    // Verify authoritative Management P&L endpoint
    const pnlRes = await getPnlRoute(
      makeRequest("http://localhost:3000/api/v1/reports/pnl?preset=today", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(pnlRes.status).toBe(200);
    const pnl = (await pnlRes.json()).data;

    expect(pnl.current.grossSalesRevenue).toBe("2400.00");
    expect(pnl.current.salesReturns).toBe("240.00");
    expect(pnl.current.netRevenue).toBe("2160.00");
    expect(pnl.current.cogs).toBe("1440.00");
    expect(pnl.current.grossProfit).toBe("720.00");
    expect(pnl.current.grossMarginPct).toBe("33.33");
    expect(pnl.current.operatingExpenses).toBe("500.00");
    expect(pnl.current.inventoryShrinkage).toBe("160.00");
    expect(pnl.current.cashOverShort).toBe("50.00");
    expect(pnl.current.totalOperatingCosts).toBe("710.00");
    expect(pnl.current.netOperatingProfit).toBe("10.00");
    expect(pnl.current.expenseBreakdown).toHaveLength(2);

    // Owner Equity & Balance Sheet Positions cleanly separated
    expect(pnl.excludedOwnerMovements.ownerDrawings).toBe("600.00");
    expect(pnl.excludedOwnerMovements.ownerCapitalIntroduced).toBe("1000.00");
    expect(pnl.reconciliation.controlBalances.cashInHand1000).toBe("1058.00");
    expect(pnl.reconciliation.controlBalances.bankUpi1010).toBe("1260.00");
    expect(pnl.reconciliation.controlBalances.customerReceivables1200).toBe("300.00");
    expect(pnl.reconciliation.controlBalances.inventoryAsset1300).toBe("3600.00");
    expect(pnl.reconciliation.controlBalances.gstInputCredit1400).toBe("60.00");
    expect(pnl.reconciliation.controlBalances.supplierPayables2000).toBe("760.00");
    expect(pnl.reconciliation.controlBalances.gstOutputPayable2100).toBe("108.00");

    // Verify 7/7 Integrity Endpoint directly
    const recRes = await getReconciliationRoute(
      makeRequest("http://localhost:3000/api/v1/finance/reconciliation", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(recRes.status).toBe(200);
    const rec = (await recRes.json()).data;
    expect(rec.ok).toBe(true);
    expect(rec.passedCount).toBe(7);
    expect(rec.totalChecks).toBe(7);
    for (const c of rec.checks as Array<{ passed: boolean }>) {
      expect(c.passed).toBe(true);
    }

    // RBAC strictly enforced: CASHIER lacks finance:view_pnl -> 403
    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Cashier 8",
        username: "cashier8",
        passwordHash: await hashPassword("CashierPass1"),
        role: "CASHIER",
      },
    });
    const loginCashier = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier8", password: "CashierPass1" },
      }),
    );
    const cashierCookie = extractSessionCookie(loginCashier);

    expect(
      (
        await getPnlRoute(
          makeRequest("http://localhost:3000/api/v1/reports/pnl?preset=today", "GET", {
            cookie: cashierCookie,
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await getReconciliationRoute(
          makeRequest("http://localhost:3000/api/v1/finance/reconciliation", "GET", {
            cookie: cashierCookie,
          }),
        )
      ).status,
    ).toBe(403);
  }, 30_000);
});
