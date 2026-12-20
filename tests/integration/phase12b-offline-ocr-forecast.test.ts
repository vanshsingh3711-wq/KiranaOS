import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import {
  clearMemoryOfflineStoreForTests,
  enqueueOfflineSale,
  syncOfflineSalesQueue,
} from "@/modules/offline/pos-queue";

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
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postExtractInvoiceRoute: (req: NextRequest) => Promise<Response>;
let getForecastRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 12B Integration Tests (Live PostgreSQL)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postExtractInvoiceRoute } = await import(
      "@/app/api/v1/purchases/extract-invoice/route"
    ));
    ({ GET: getForecastRoute } = await import("@/app/api/v1/inventory/forecast/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await clearMemoryOfflineStoreForTests();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("replays offline queue to POS route with deterministic conflict capture, extracts supplier bill OCR drafts & forecasts seasonal demand", async () => {
    // 1. Setup store + owner + cashier
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase12B Stores",
          storeName: "Phase12B Counter",
          ownerName: "Owner 12B",
          username: "owner12b",
          password: "Password@123",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const store = await prisma.store.findFirstOrThrow();
    const ownerCookie = extractSessionCookie(bootRes);

    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Cashier 12B",
        username: "cashier12b",
        passwordHash: await hashPassword("Password@123"),
        role: "CASHIER",
        isActive: true,
      },
    });
    const cashierCookie = extractSessionCookie(
      await postLoginRoute(
        makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
          body: { username: "cashier12b", password: "Password@123" },
        }),
      ),
    );

    // 2. Units, category, supplier w/ GSTIN, product & opening stock via purchase
    const unitsJson = await (
      await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }))
    ).json();
    const units = unitsJson.data as Array<{ id: string; code: string }>;
    const pcsId = (units.find((u) => u.code === "pcs") ?? units[0])!.id;

    const catJson = await (
      await postCategoriesRoute(
        makeRequest("http://localhost:3000/api/v1/categories", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: { name: "Groceries" },
        }),
      )
    ).json();
    const catId = catJson.data.id as string;

    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Sahyadri Traders", gstin: "27ABCDE1234F1Z5" },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Amul Gold Milk 1L",
          categoryId: catId,
          preferredSupplierId: supplierId,
          sku: "AMUL-MILK-1L",
          barcode: "8901262111111",
          baseUnitId: pcsId,
          defaultPurchaseUnitId: pcsId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsId,
          saleToBaseFactor: 1,
          purchasePrice: "60.00",
          mrp: "68.00",
          sellingPrice: "66.00",
          gstRate: "5.00",
          taxMode: "INCLUSIVE",
          minStockLevel: 5,
        },
      }),
    );
    expect(prodRes.status).toBe(201);
    const prodId = (await prodRes.json()).data.id as string;

    await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [{ productId: prodId, unitId: pcsId, unitQty: "20", unitPrice: "60.00", gstRate: "5.00" }],
          initialPayment: { paymentMethod: "CASH", amount: "1200.00" },
        },
      }),
    );

    const custJson = await (
      await postCustomersRoute(
        makeRequest("http://localhost:3000/api/v1/customers", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: { name: "Suresh Patil", phone: "9833344455", creditLimit: "100.00" },
        }),
      )
    ).json();
    const custId = custJson.data.id as string;

    // 3. Offline POS Queue -> Live Replay & Conflict Quarantine
    await enqueueOfflineSale({
      idempotencyKey: randomUUID(),
      customerName: null,
      grandTotal: "330.00",
      payload: {
        action: "COMPLETE",
        customerId: null,
        overrideCreditLimit: false,
        billDiscountAmount: "0.00",
        items: [{ productId: prodId, unitId: pcsId, unitQty: "5", unitPrice: "66.00", lineDiscountAmount: "0.00" }],
        payments: [{ paymentMethod: "CASH", amount: "330.00" }],
        creditAmount: "0.00",
      },
    });
    await enqueueOfflineSale({
      idempotencyKey: randomUUID(),
      customerName: "Suresh Patil",
      grandTotal: "330.00",
      payload: {
        action: "COMPLETE",
        customerId: custId,
        overrideCreditLimit: false,
        billDiscountAmount: "0.00",
        items: [{ productId: prodId, unitId: pcsId, unitQty: "5", unitPrice: "66.00", lineDiscountAmount: "0.00" }],
        payments: [],
        creditAmount: "330.00",
      },
    });

    const routeFetchAdapter: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("host", "localhost:3000");
      headers.set("origin", "http://localhost:3000");
      headers.set("cookie", `${SESSION_COOKIE_NAME}=${cashierCookie}`);
      return postSalesRoute(
        new NextRequest(`http://localhost:3000${String(input)}`, {
          method: "POST",
          headers,
          body: init?.body,
        }),
      );
    };

    const syncResult = await syncOfflineSalesQueue(routeFetchAdapter);
    expect(syncResult.syncedCount).toBe(1);
    expect(syncResult.conflictCount).toBe(1);
    expect(syncResult.records.find((r) => r.status === "SYNCED")?.serverInvoiceNumber).toMatch(/^INV-/);
    expect(syncResult.records.find((r) => r.status === "CONFLICT")?.conflictCode).toBe(
      "CREDIT_LIMIT_EXCEEDED",
    );

    // 4. Invoice OCR / Supplier Text Extraction
    const cashierOcrDenied = await postExtractInvoiceRoute(
      makeRequest("http://localhost:3000/api/v1/purchases/extract-invoice", "POST", {
        cookie: cashierCookie,
        body: { rawText: "Amul Gold Milk 1L, 10, 60.00, 5" },
      }),
    );
    expect(cashierOcrDenied.status).toBe(403);

    const ocrRes = await postExtractInvoiceRoute(
      makeRequest("http://localhost:3000/api/v1/purchases/extract-invoice", "POST", {
        cookie: ownerCookie,
        body: {
          rawText:
            "GSTIN: 27ABCDE1234F1Z5\nInvoice No: SAH-771\nAmul Gold Milk 1L, 12, 59.00, 5\nUnknown Soap Bar, 4, 25.00, 18",
        },
      }),
    );
    expect(ocrRes.status).toBe(200);
    const ocrData = (await ocrRes.json()).data;
    expect(ocrData.matchedSupplierId).toBe(supplierId);
    expect(ocrData.invoiceNumber).toBe("SAH-771");
    expect(ocrData.matchedCount).toBe(1);
    expect(ocrData.unmatchedCount).toBe(1);
    expect(ocrData.items[0].matchedProductId).toBe(prodId);

    // 5. Seasonal Demand Forecast endpoint & boost scaling
    const baseFcRes = await getForecastRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/forecast?horizonDays=14&seasonalBoostPct=0", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(baseFcRes.status).toBe(200);
    const baseFc = (await baseFcRes.json()).data;
    expect(baseFc.weekdaySeasonality).toHaveLength(7);
    expect(baseFc.forecasts.length).toBeGreaterThanOrEqual(1);
    const baseDemand = Number(baseFc.forecasts[0].projectedHorizonDemand);

    const boostedFcRes = await getForecastRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/forecast?horizonDays=14&seasonalBoostPct=50", "GET", {
        cookie: ownerCookie,
      }),
    );
    const boostedFc = (await boostedFcRes.json()).data;
    expect(Number(boostedFc.forecasts[0].projectedHorizonDemand)).toBeGreaterThan(baseDemand);
  });
});
