import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getPermissionsForRole } from "@/modules/auth/permissions";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let verifyIntegrity: typeof import("@/modules/accounting/reconciliation.service").verifyIntegrity;
let getQuickEntryWorkspaceData: typeof import("@/modules/quick-entry/quick-entry.queries").getQuickEntryWorkspaceData;
let SESSION_COOKIE_NAME: string;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let getExpenseCategoriesRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSaleCompleteRoute: (
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSaleVoidRoute: (
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postExpenseVoidRoute: (
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postQuickBatchRoute: (req: NextRequest) => Promise<Response>;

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
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function cleanAllTables() {
  await prisma.whatsAppOutbox.deleteMany({});
  await prisma.voiceCommandLog.deleteMany({});
  await prisma.storeTransferItem.deleteMany({});
  await prisma.storeTransfer.deleteMany({});
  await prisma.idempotencyRecord.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.journalLine.deleteMany({});
  await prisma.journalEntry.deleteMany({});
  await prisma.cashbookEntry.deleteMany({});
  await prisma.cashRegisterSession.deleteMany({});
  await prisma.ownerTransaction.deleteMany({});
  await prisma.expense.deleteMany({});
  await prisma.salesReturnItem.deleteMany({});
  await prisma.salesReturn.deleteMany({});
  await prisma.customerPayment.deleteMany({});
  await prisma.customerLedgerEntry.deleteMany({});
  await prisma.salePayment.deleteMany({});
  await prisma.saleItem.deleteMany({});
  await prisma.sale.deleteMany({});
  await prisma.customer.deleteMany({});
  await prisma.purchaseReturnItem.deleteMany({});
  await prisma.purchaseReturn.deleteMany({});
  await prisma.supplierPayment.deleteMany({});
  await prisma.supplierLedgerEntry.deleteMany({});
  await prisma.stockCountItem.deleteMany({});
  await prisma.stockCountSession.deleteMany({});
  await prisma.stockMovement.deleteMany({});
  await prisma.inventoryBatch.deleteMany({});
  await prisma.purchaseItem.deleteMany({});
  await prisma.purchase.deleteMany({});
  await prisma.purchaseOrderItem.deleteMany({});
  await prisma.purchaseOrder.deleteMany({});
  await prisma.supplier.deleteMany({});
  await prisma.inventoryBalance.deleteMany({});
  await prisma.productUnit.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.unitOfMeasure.deleteMany({});
  await prisma.expenseCategory.deleteMany({});
  await prisma.account.deleteMany({});
  await prisma.sequenceCounter.deleteMany({});
  await prisma.loginHistory.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.user.deleteMany({});
  await prisma.store.deleteMany({});
  await prisma.business.deleteMany({});
}

describe("Quick Entry Mode Integration Tests (Live PostgreSQL)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ verifyIntegrity } = await import("@/modules/accounting/reconciliation.service"));
    ({ getQuickEntryWorkspaceData } = await import("@/modules/quick-entry/quick-entry.queries"));
    ({ SESSION_COOKIE_NAME } = await import("@/modules/auth/session"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ GET: getExpenseCategoriesRoute } = await import("@/app/api/v1/expense-categories/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSaleCompleteRoute } = await import("@/app/api/v1/sales/[id]/complete/route"));
    ({ POST: postSaleVoidRoute } = await import("@/app/api/v1/sales/[id]/void/route"));
    ({ POST: postExpenseVoidRoute } = await import("@/app/api/v1/expenses/[id]/void/route"));
    ({ POST: postQuickBatchRoute } = await import("@/app/api/v1/quick-entry/batch/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("handles quick sales, udhaar, purchases, expenses, repayments, stock adjustments, accumulated batch entry, controlled undo, duplicate idempotency & preserves 7/7 integrity", async () => {
    // 1. Setup store + products + stock + customer + supplier
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Quick Kirana Store",
          storeName: "Quick Store Main",
          ownerName: "Owner Quick",
          username: "ownerquick",
          password: "Password@123",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();
    const ownerUser = await prisma.user.findFirstOrThrow();

    const unitsJson = await (
      await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }))
    ).json();
    const pcsId = (unitsJson.data as Array<{ id: string; code: string }>).find((u) => u.code === "pcs")!.id;

    const catId = (
      await (
        await postCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/categories", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Daily Needs" },
          }),
        )
      ).json()
    ).data.id as string;

    const sugarId = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Madhur Sugar 1kg",
              categoryId: catId,
              sku: "SUG-1KG",
              barcode: "8901111222233",
              baseUnitId: pcsId,
              defaultPurchaseUnitId: pcsId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcsId,
              saleToBaseFactor: 1,
              purchasePrice: "40.00",
              mrp: "52.00",
              sellingPrice: "48.00",
              gstRate: "0.00",
            },
          }),
        )
      ).json()
    ).data.id as string;

    const biscuitId = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Parle-G Gold",
              categoryId: catId,
              sku: "PARLE-10",
              baseUnitId: pcsId,
              defaultPurchaseUnitId: pcsId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcsId,
              saleToBaseFactor: 1,
              purchasePrice: "8.00",
              mrp: "10.00",
              sellingPrice: "10.00",
              gstRate: "0.00",
            },
          }),
        )
      ).json()
    ).data.id as string;

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: sugarId, unitId: pcsId, qty: "20", unitCost: "40.00" },
      }),
    );
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: biscuitId, unitId: pcsId, qty: "30", unitCost: "8.00" },
      }),
    );

    const supplierId = (
      await (
        await postSuppliersRoute(
          makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Shree Wholesale Distributors", phone: "9898989898" },
          }),
        )
      ).json()
    ).data.id as string;

    const customerId = (
      await (
        await postCustomersRoute(
          makeRequest("http://localhost:3000/api/v1/customers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Ramesh Patil", phone: "9111222333", creditLimit: "1000.00" },
          }),
        )
      ).json()
    ).data.id as string;

    const expCatJson = await (
      await getExpenseCategoriesRoute(
        makeRequest("http://localhost:3000/api/v1/expense-categories", "GET", {
          cookie: ownerCookie,
        }),
      )
    ).json();
    const expenseCatId = (expCatJson.data as Array<{ id: string }>)[0]!.id;

    // 2. Duplicate Submission Idempotency Check on Quick Sale (multi-product)
    const saleKey = `qe-sale-${randomUUID()}`;
    const multiSaleBody = {
      action: "COMPLETE",
      customerId: null,
      items: [
        { productId: sugarId, unitId: pcsId, unitQty: "1", unitPrice: "48.00", lineDiscountAmount: "0.00" },
        { productId: biscuitId, unitId: pcsId, unitQty: "2", unitPrice: "10.00", lineDiscountAmount: "0.00" },
      ],
      payments: [{ paymentMethod: "CASH", amount: "68.00", referenceNumber: null }],
      creditAmount: "0.00",
    };

    const saleRes1 = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: saleKey,
        body: multiSaleBody,
      }),
    );
    expect(saleRes1.status).toBe(201);
    const saleId1 = (await saleRes1.json()).data.id as string;

    // Exact replay with same Idempotency-Key must NOT create a second sale or stock deduction
    const saleRes2 = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: saleKey,
        body: multiSaleBody,
      }),
    );
    expect(saleRes2.status).toBe(201);
    expect((await saleRes2.json()).data.id).toBe(saleId1);

    const sugarBalAfterSale = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: sugarId } },
    });
    expect(Number(sugarBalAfterSale.onHandQty)).toBe(19);

    // 3. Accumulated Multi-Operation Batch Entry (Udhaar + Purchase + Expense + Repayment + Stock Adjust + Ambiguous Rejected Op)
    const udhaarKey = `qe-udhaar-${randomUUID()}`;
    const purchaseKey = `qe-purch-${randomUUID()}`;
    const expenseKey = `qe-exp-${randomUUID()}`;
    const repayKey = `qe-repay-${randomUUID()}`;
    const stockKey = `qe-stock-${randomUUID()}`;
    const ambiguousUdhaarKey = `qe-bad-udhaar-${randomUUID()}`;

    const batchRes = await postQuickBatchRoute(
      makeRequest("http://localhost:3000/api/v1/quick-entry/batch", "POST", {
        cookie: ownerCookie,
        body: {
          operations: [
            {
              clientOpId: "op-udhaar",
              idempotencyKey: udhaarKey,
              kind: "SALE",
              payload: {
                action: "COMPLETE",
                customerId,
                items: [
                  {
                    productId: sugarId,
                    unitId: pcsId,
                    unitQty: "2",
                    unitPrice: "48.00",
                    lineDiscountAmount: "0.00",
                  },
                ],
                payments: [],
                creditAmount: "96.00",
              },
            },
            {
              clientOpId: "op-ambiguous-udhaar",
              idempotencyKey: ambiguousUdhaarKey,
              kind: "SALE",
              payload: {
                action: "COMPLETE",
                customerId: null,
                items: [
                  {
                    productId: biscuitId,
                    unitId: pcsId,
                    unitQty: "1",
                    unitPrice: "10.00",
                    lineDiscountAmount: "0.00",
                  },
                ],
                payments: [],
                creditAmount: "10.00",
              },
            },
            {
              clientOpId: "op-purchase",
              idempotencyKey: purchaseKey,
              kind: "PURCHASE",
              payload: {
                supplierId,
                freightCharges: "0.00",
                items: [
                  {
                    productId: sugarId,
                    unitId: pcsId,
                    unitQty: "5",
                    unitPrice: "40.00",
                    discountAmount: "0.00",
                    gstRate: "0.00",
                  },
                ],
                initialPayment: null,
              },
            },
            {
              clientOpId: "op-expense",
              idempotencyKey: expenseKey,
              kind: "EXPENSE",
              payload: {
                categoryId: expenseCatId,
                amount: "120.00",
                paymentMethod: "CASH",
                notes: "Quick tea & shop transport",
              },
            },
            {
              clientOpId: "op-repay",
              idempotencyKey: repayKey,
              kind: "REPAYMENT",
              customerId,
              payload: {
                amount: "50.00",
                paymentMethod: "UPI",
                referenceNumber: null,
                notes: "Quick partial Udhaar repayment",
              },
            },
            {
              clientOpId: "op-stock",
              idempotencyKey: stockKey,
              kind: "STOCK_ADJUSTMENT",
              payload: {
                productId: biscuitId,
                unitId: pcsId,
                qty: "2",
                movementType: "DAMAGE_WRITE_OFF",
                reason: "Crushed biscuit packets",
              },
            },
          ],
        },
      }),
    );

    expect(batchRes.status).toBe(200);
    const batchJson = await batchRes.json();
    expect(batchJson.data.totalCount).toBe(6);
    expect(batchJson.data.succeededCount).toBe(5);
    expect(batchJson.data.failedCount).toBe(1);

    const resultsById = new Map(
      (batchJson.data.results as Array<{ clientOpId: string; status: string; entityId?: string; errorMessage?: string }>).map(
        (r) => [r.clientOpId, r],
      ),
    );
    expect(resultsById.get("op-ambiguous-udhaar")?.status).toBe("FAILED");
    expect(resultsById.get("op-udhaar")?.status).toBe("SUCCESS");
    expect(resultsById.get("op-purchase")?.status).toBe("SUCCESS");
    expect(resultsById.get("op-expense")?.status).toBe("SUCCESS");
    expect(resultsById.get("op-repay")?.status).toBe("SUCCESS");
    expect(resultsById.get("op-stock")?.status).toBe("SUCCESS");

    // Verify customer balance: Udhaar +96 - Repayment 50 = 46.00
    const customerAfter = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(customerAfter.currentBalance.toFixed(2)).toBe("46.00");

    // Verify sugar stock: 19 - 2 (udhaar sale) + 5 (quick purchase) = 22
    const sugarBalAfterBatch = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: sugarId } },
    });
    expect(Number(sugarBalAfterBatch.onHandQty)).toBe(22);

    // Verify biscuit stock: 30 - 2 (multi sale) - 2 (damage write-off) = 26
    const biscuitBalAfterBatch = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: biscuitId } },
    });
    expect(Number(biscuitBalAfterBatch.onHandQty)).toBe(26);

    // 4. Controlled Undo of Quick Sale & Quick Expense
    const undoSaleRes = await postSaleVoidRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${saleId1}/void`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Quick Entry Controlled Undo" },
      }),
      { params: Promise.resolve({ id: saleId1 }) },
    );
    expect(undoSaleRes.status).toBe(200);

    const expenseId = resultsById.get("op-expense")!.entityId!;
    const undoExpenseRes = await postExpenseVoidRoute(
      makeRequest(`http://localhost:3000/api/v1/expenses/${expenseId}/void`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { reason: "Quick Entry Expense Undo" },
      }),
      { params: Promise.resolve({ id: expenseId }) },
    );
    expect(undoExpenseRes.status).toBe(200);

    // After voiding saleId1 (1 Sugar, 2 Biscuit): Sugar = 22 + 1 = 23, Biscuit = 26 + 2 = 28
    const sugarFinal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: sugarId } },
    });
    const biscuitFinal = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: biscuitId } },
    });
    expect(Number(sugarFinal.onHandQty)).toBe(23);
    expect(Number(biscuitFinal.onHandQty)).toBe(28);

    // 5. Verify Workspace query helper returns favourites, customers, suppliers & expense categories
    const workspace = await getQuickEntryWorkspaceData({
      sessionId: "test-session",
      userId: ownerUser.id,
      tenantId: store.businessId,
      storeId: store.id,
      role: "OWNER",
      fullName: ownerUser.fullName,
      username: ownerUser.username,
      preferredLocale: ownerUser.preferredLocale,
      maxDiscountPct: ownerUser.maxDiscountPct.toFixed(2),
      permissions: getPermissionsForRole("OWNER"),
      entitlements: [],
      entitlementLimits: {},
      tenant: {
        id: store.businessId,
        name: "Quick Entry Shop",
        slug: "quick-entry-shop",
        status: "ACTIVE",
        planCode: "CORE",
      },
      store: {
        id: store.id,
        name: store.name,
        code: store.code,
        slug: store.slug,
        defaultLocale: store.defaultLocale,
        currency: store.currency,
        timezone: store.timezone,
      },
    });
    expect(workspace.products.length).toBe(2);
    expect(workspace.topFavouriteIds).toContain(sugarId);
    expect(workspace.customers.length).toBe(1);
    expect(workspace.suppliers.length).toBe(1);
    expect(workspace.expenseCategories.length).toBeGreaterThan(0);
    expect(workspace.heldBills).toEqual([]);

    // 5b. Quick Sell Hold & Resume flow (HOLD -> visible in workspace -> COMPLETE)
    const holdRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "HOLD",
          customerId,
          billDiscountAmount: "0.00",
          notes: "Quick Sell Hold",
          items: [
            {
              productId: sugarId,
              unitId: pcsId,
              unitQty: "1",
              unitPrice: "48.00",
              lineDiscountAmount: "0.00",
            },
          ],
        },
      }),
    );
    expect(holdRes.status).toBe(201);
    const heldId = (await holdRes.json()).data.id as string;

    const workspaceWithHold = await getQuickEntryWorkspaceData({
      sessionId: "test-session",
      userId: ownerUser.id,
      tenantId: store.businessId,
      storeId: store.id,
      role: "OWNER",
      fullName: ownerUser.fullName,
      username: ownerUser.username,
      preferredLocale: ownerUser.preferredLocale,
      maxDiscountPct: ownerUser.maxDiscountPct.toFixed(2),
      permissions: getPermissionsForRole("OWNER"),
      entitlements: [],
      entitlementLimits: {},
      tenant: {
        id: store.businessId,
        name: "Quick Entry Shop",
        slug: "quick-entry-shop",
        status: "ACTIVE",
        planCode: "CORE",
      },
      store: {
        id: store.id,
        name: store.name,
        code: store.code,
        slug: store.slug,
        defaultLocale: store.defaultLocale,
        currency: store.currency,
        timezone: store.timezone,
      },
    });
    expect(workspaceWithHold.heldBills).toHaveLength(1);
    expect(workspaceWithHold.heldBills[0]?.id).toBe(heldId);
    expect(workspaceWithHold.heldBills[0]?.items[0]?.productName).toBe("Madhur Sugar 1kg");

    const completeHeldRes = await postSaleCompleteRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${heldId}/complete`, "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          customerId,
          billDiscountAmount: "0.00",
          items: [
            {
              productId: sugarId,
              unitId: pcsId,
              unitQty: "1",
              unitPrice: "48.00",
              lineDiscountAmount: "0.00",
            },
          ],
          payments: [{ paymentMethod: "CASH", amount: "48.00" }],
          creditAmount: "0.00",
        },
      }),
      { params: Promise.resolve({ id: heldId }) },
    );
    expect(completeHeldRes.status).toBe(200);

    // 6. Full Accounting & Inventory 7/7 Integrity Verification
    const integrity = await verifyIntegrity(store.id);
    expect(integrity.ok).toBe(true);
    expect(integrity.checks.every((c) => c.passed)).toBe(true);
  });
});
