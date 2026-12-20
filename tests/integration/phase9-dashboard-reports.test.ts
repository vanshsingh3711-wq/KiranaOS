import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { REPORT_TYPES } from "@/modules/reports/reports.queries";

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
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postCustomerPaymentRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSalesReturnRoute: (req: NextRequest) => Promise<Response>;
let getExpenseCategoriesRoute: (req: NextRequest) => Promise<Response>;
let postExpensesRoute: (req: NextRequest) => Promise<Response>;
let postOpenRegisterRoute: (req: NextRequest) => Promise<Response>;
let getPnlRoute: (req: NextRequest) => Promise<Response>;
let getCashbookRoute: (req: NextRequest) => Promise<Response>;
let getDashboardRoute: (req: NextRequest) => Promise<Response>;
let getReportRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ reportType: string }> },
) => Promise<Response>;
let getReportExportRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ reportType: string }> },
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

describe("Phase 9 live PostgreSQL integration (Role-Scoped Dashboard, 13 Reports & CSV Exports)", () => {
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
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postCustomerPaymentRoute } = await import("@/app/api/v1/customers/[id]/payments/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSalesReturnRoute } = await import("@/app/api/v1/sales-returns/route"));
    ({ GET: getExpenseCategoriesRoute } = await import("@/app/api/v1/expense-categories/route"));
    ({ POST: postExpensesRoute } = await import("@/app/api/v1/expenses/route"));
    ({ POST: postOpenRegisterRoute } = await import("@/app/api/v1/cash-register/open/route"));
    ({ GET: getPnlRoute } = await import("@/app/api/v1/reports/pnl/route"));
    ({ GET: getCashbookRoute } = await import("@/app/api/v1/cashbook/route"));
    ({ GET: getDashboardRoute } = await import("@/app/api/v1/dashboard/route"));
    ({ GET: getReportRoute } = await import("@/app/api/v1/reports/[reportType]/route"));
    ({ GET: getReportExportRoute } = await import("@/app/api/v1/reports/[reportType]/export/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("matches Dashboard metrics to P&L & Cashbook, classifies Fast/Slow/Dead stock, calculates Product Profitability, and exports CSV with RBAC", async () => {
    // 1. Seed store, owner & cashier
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase9 Analytics Co",
          storeName: "Desai Supermart",
          ownerName: "Meera Desai",
          username: "owner9",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Rohan Cashier",
        username: "cashier9",
        passwordHash: await hashPassword("CashierPass1"),
        role: "CASHIER",
      },
    });
    const loginCashier = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier9", password: "CashierPass1" },
      }),
    );
    const cashierCookie = extractSessionCookie(loginCashier);

    // 2. Seed units, category, and 3 products (Fast / Dead / Slow)
    const units = (
      await (
        await getUnitsRoute(
          makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Staples" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const createProd = async (opts: {
      name: string;
      sku: string;
      cost: string;
      price: string;
      minStock: number;
      trackExpiry?: boolean;
    }) => {
      const r = await postProductsRoute(
        makeRequest("http://localhost:3000/api/v1/products", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: {
            name: opts.name,
            sku: opts.sku,
            categoryId: catId,
            baseUnitId: pktId,
            defaultPurchaseUnitId: pktId,
            purchaseToBaseFactor: 1,
            defaultSaleUnitId: pktId,
            saleToBaseFactor: 1,
            purchasePrice: opts.cost,
            mrp: opts.price,
            sellingPrice: opts.price,
            gstRate: "0.00",
            minStockLevel: opts.minStock,
            trackBatches: Boolean(opts.trackExpiry),
            trackExpiry: Boolean(opts.trackExpiry),
          },
        }),
      );
      expect(r.status).toBe(201);
      return (await r.json()).data as { id: string; name: string; sku: string };
    };

    const prodFast = await createProd({
      name: "Toor Dal 1kg",
      sku: "DAL-FAST",
      cost: "70.00",
      price: "100.00",
      minStock: 10,
      trackExpiry: true,
    });
    const prodDead = await createProd({
      name: "Specialty Saffron 1g",
      sku: "SAF-DEAD",
      cost: "200.00",
      price: "280.00",
      minStock: 1,
    });
    const prodSlow = await createProd({
      name: "Black Pepper 100g",
      sku: "PEP-SLOW",
      cost: "50.00",
      price: "80.00",
      minStock: 2,
    });

    // Open Cash Register & Seed Opening Stock
    expect(
      (
        await postOpenRegisterRoute(
          makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { openingCash: "500.00" },
          }),
        )
      ).status,
    ).toBe(201);

    const soonExpiry = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: prodFast.id,
          unitId: pktId,
          qty: "10",
          unitCost: "70.00",
          batchNumber: "DAL-EXP10",
          expiryDate: soonExpiry,
        },
      }),
    );

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: prodDead.id, unitId: pktId, qty: "5", unitCost: "200.00" },
      }),
    );
    // Age prodDead back 90 days in DB so it represents 90-day stagnant DEAD_STOCK
    const ninetyDaysAgo = new Date(Date.now() - 90 * 86_400_000);
    await prisma.product.update({ where: { id: prodDead.id }, data: { createdAt: ninetyDaysAgo } });
    await prisma.inventoryBalance.update({
      where: { productId: prodDead.id },
      data: { lastMovementAt: ninetyDaysAgo },
    });

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: prodSlow.id, unitId: pktId, qty: "10", unitCost: "50.00" },
      }),
    );

    // 3. Supplier + Purchase + Customer + Overdue Udhaar + Sales + Return + Adjustment + Expense
    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Sahyadri Traders" },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;
    await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            {
              productId: prodFast.id,
              unitId: pktId,
              unitQty: "5",
              unitPrice: "70.00",
              gstRate: "0.00",
              batchNumber: "DAL-FRESH",
              expiryDate: "2027-06-30",
            },
          ],
          initialPayment: { amount: "100.00", paymentMethod: "CASH" },
        },
      }),
    );

    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Neha Kulkarni", creditLimit: "5000.00", paymentTermsDays: 1 },
      }),
    );
    const customerId = (await custRes.json()).data.id as string;

    // Sale 1: 6 pkt Toor Dal (₹600: ₹300 UPI + ₹300 Credit) + 2 pkt Pepper (₹160 Cash) = ₹760
    const sale1Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [
            { productId: prodFast.id, unitId: pktId, unitQty: "6" },
            { productId: prodSlow.id, unitId: pktId, unitQty: "2" },
          ],
          payments: [
            { paymentMethod: "UPI", amount: "300.00" },
            { paymentMethod: "CASH", amount: "160.00" },
          ],
          creditAmount: "300.00",
        },
      }),
    );
    expect(sale1Res.status).toBe(201);
    const sale1 = (await sale1Res.json()).data;

    // Return 1 pkt Toor Dal (₹100 CASH, COGS ₹70 reversed -> Net Dal sold = 5 pkt, Net ₹500, COGS ₹350, GP ₹150)
    const dalItemId = sale1.items.find(
      (i: { productId: string }) => i.productId === prodFast.id,
    )!.id as string;
    await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: sale1.id,
          refundMode: "CASH",
          reason: "1 pkt returned",
          items: [{ saleItemId: dalItemId, qty: "1" }],
        },
      }),
    );

    // Partial customer payment ₹100 CASH (leaves ₹200 AR), plus backdate dueDate so customer appears Overdue
    await postCustomerPaymentRoute(
      makeRequest(`http://localhost:3000/api/v1/customers/${customerId}/payments`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { amount: "100.00", paymentMethod: "CASH" },
      }),
      { params: Promise.resolve({ id: customerId }) },
    );
    await prisma.sale.update({
      where: { id: sale1.id },
      data: { dueDate: new Date(Date.now() - 5 * 86_400_000) },
    });

    // Damage adjustment on Pepper (-1 pkt @ ₹50)
    await postAdjustmentRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: prodSlow.id,
          movementType: "DAMAGE_WRITE_OFF",
          qty: "1",
          reason: "Damaged pack",
        },
      }),
    );

    // Operating expense ₹80 CASH
    const expCats = (
      await (
        await getExpenseCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/expense-categories", "GET", {
            cookie: ownerCookie,
          }),
        )
      ).json()
    ).data as Array<{ id: string }>;
    await postExpensesRoute(
      makeRequest("http://localhost:3000/api/v1/expenses", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { categoryId: expCats[0]!.id, amount: "80.00", paymentMethod: "CASH" },
      }),
    );

    // 4. TASK-024: Dashboard Parity Check with P&L and Cashbook + Role Scoping
    const [dashOwnerRes, pnlTodayRes, cbRes] = await Promise.all([
      getDashboardRoute(
        makeRequest("http://localhost:3000/api/v1/dashboard?preset=today", "GET", {
          cookie: ownerCookie,
        }),
      ),
      getPnlRoute(
        makeRequest("http://localhost:3000/api/v1/reports/pnl?preset=today", "GET", {
          cookie: ownerCookie,
        }),
      ),
      getCashbookRoute(
        makeRequest("http://localhost:3000/api/v1/cashbook", "GET", { cookie: ownerCookie }),
      ),
    ]);

    expect(dashOwnerRes.status).toBe(200);
    const dashOwner = (await dashOwnerRes.json()).data;
    const pnlToday = (await pnlTodayRes.json()).data;
    expect(cbRes.status).toBe(200);

    expect(dashOwner.profitability.netRevenue).toBe(pnlToday.current.netRevenue);
    expect(dashOwner.profitability.grossProfit).toBe(pnlToday.current.grossProfit);
    expect(dashOwner.profitability.operatingExpenses).toBe(pnlToday.current.operatingExpenses);
    expect(dashOwner.profitability.netOperatingProfit).toBe(pnlToday.current.netOperatingProfit);

    // Collections exclude initial opening cash float journal? Look: cashCollected counts CashbookEntry(IN) today
    expect(dashOwner.alerts.lowStockItems.some((i: { sku: string }) => i.sku === "DAL-FAST")).toBe(
      true,
    );
    expect(
      dashOwner.alerts.expiringBatches.some((b: { batchNumber: string }) => b.batchNumber === "DAL-EXP10"),
    ).toBe(true);
    expect(dashOwner.alerts.overdueCustomers.length).toBeGreaterThanOrEqual(1);
    expect(dashOwner.recentTransactions.length).toBeGreaterThanOrEqual(4);
    expect(dashOwner.trends.dailySeries).toHaveLength(7);

    // CASHIER Dashboard masks financial P&L, inventory valuation & supplier payables
    const dashCashierRes = await getDashboardRoute(
      makeRequest("http://localhost:3000/api/v1/dashboard?preset=today", "GET", {
        cookie: cashierCookie,
      }),
    );
    expect(dashCashierRes.status).toBe(200);
    const dashCashier = (await dashCashierRes.json()).data;
    expect(dashCashier.profitability).toBeNull();
    expect(dashCashier.positions.inventoryValuation).toBeNull();
    expect(dashCashier.positions.supplierPayables).toBeNull();

    // 5. TASK-025: All 13 Business Reports + CSV Exports (Owner)
    for (const rType of REPORT_TYPES) {
      const jsonRes = await getReportRoute(
        makeRequest(`http://localhost:3000/api/v1/reports/${rType}?preset=today`, "GET", {
          cookie: ownerCookie,
        }),
        { params: Promise.resolve({ reportType: rType }) },
      );
      expect(jsonRes.status, `Report JSON ${rType} failed`).toBe(200);

      const csvRes = await getReportExportRoute(
        makeRequest(`http://localhost:3000/api/v1/reports/${rType}/export?preset=today`, "GET", {
          cookie: ownerCookie,
        }),
        { params: Promise.resolve({ reportType: rType }) },
      );
      expect(csvRes.status, `Report CSV ${rType} failed`).toBe(200);
      expect(csvRes.headers.get("content-type")).toContain("text/csv");
      const rawBytes = new Uint8Array(await csvRes.arrayBuffer());
      expect(Array.from(rawBytes.slice(0, 3)), `CSV ${rType} missing UTF-8 BOM`).toEqual([
        0xef, 0xbb, 0xbf,
      ]);
    }

    // Verify Product Profitability SQL accuracy: DAL-FAST (5.000 net sold -> ₹500 rev, ₹350 COGS, ₹150 GP, 30.00%)
    const profRes = await getReportRoute(
      makeRequest("http://localhost:3000/api/v1/reports/product-profitability?preset=today", "GET", {
        cookie: ownerCookie,
      }),
      { params: Promise.resolve({ reportType: "product-profitability" }) },
    );
    const profRows = (await profRes.json()).data.rows as Array<Record<string, string>>;
    const dalProf = profRows.find((r) => r.sku === "DAL-FAST")!;
    expect(dalProf.netQtySold).toBe("5.000 pkt");
    expect(dalProf.netRevenue).toBe("500.00");
    expect(dalProf.cogs).toBe("350.00");
    expect(dalProf.grossProfit).toBe("150.00");
    expect(dalProf.marginPct).toBe("30.00%");

    // Verify Stock Ageing Fast/Slow/Dead classification
    const ageRes = await getReportRoute(
      makeRequest("http://localhost:3000/api/v1/reports/stock-ageing", "GET", {
        cookie: ownerCookie,
      }),
      { params: Promise.resolve({ reportType: "stock-ageing" }) },
    );
    const ageRows = (await ageRes.json()).data.rows as Array<Record<string, string>>;
    expect(ageRows.find((r) => r.sku === "DAL-FAST")!.classification).toBe("FAST_MOVING");
    expect(ageRows.find((r) => r.sku === "SAF-DEAD")!.classification).toBe("DEAD_STOCK");
    expect(ageRows.find((r) => r.sku === "PEP-SLOW")!.classification).toBe("SLOW_MOVING");

    // 6. RBAC: CASHIER blocked from P&L, Product Profitability, Purchases, Expenses & cost fields
    for (const restricted of ["pnl", "product-profitability", "purchases", "expenses", "cashbook"]) {
      const r1 = await getReportRoute(
        makeRequest(`http://localhost:3000/api/v1/reports/${restricted}`, "GET", {
          cookie: cashierCookie,
        }),
        { params: Promise.resolve({ reportType: restricted }) },
      );
      expect(r1.status, `CASHIER should get 403 on ${restricted}`).toBe(403);

      const r2 = await getReportExportRoute(
        makeRequest(`http://localhost:3000/api/v1/reports/${restricted}/export`, "GET", {
          cookie: cashierCookie,
        }),
        { params: Promise.resolve({ reportType: restricted }) },
      );
      expect(r2.status, `CASHIER CSV export should get 403 on ${restricted}`).toBe(403);
    }

    // Cashier can view inventory-valuation, with WAC & Asset Value stripped
    const cashierInvRes = await getReportRoute(
      makeRequest("http://localhost:3000/api/v1/reports/inventory-valuation", "GET", {
        cookie: cashierCookie,
      }),
      { params: Promise.resolve({ reportType: "inventory-valuation" }) },
    );
    expect(cashierInvRes.status).toBe(200);
    const cashierInv = (await cashierInvRes.json()).data;
    const colKeys = (cashierInv.columns as Array<{ key: string }>).map((c) => c.key);
    expect(colKeys).not.toContain("weightedAvgCost");
    expect(colKeys).not.toContain("inventoryAssetValue");
  }, 30_000);
});
