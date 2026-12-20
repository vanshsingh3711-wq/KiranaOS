import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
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
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let getReportExportRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ reportType: string }> },
) => Promise<Response>;
let getPnlPdfRoute: (req: NextRequest) => Promise<Response>;
let getSalePdfRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let getWhatsAppOutboxRoute: (req: NextRequest) => Promise<Response>;
let postWhatsAppOutboxRoute: (req: NextRequest) => Promise<Response>;
let getRestockingRoute: (req: NextRequest) => Promise<Response>;
let postRestockingRoute: (req: NextRequest) => Promise<Response>;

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
  await prisma.idempotencyRecord.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.whatsAppOutbox.deleteMany({});
  await prisma.voiceCommandLog.deleteMany({});
  await prisma.storeTransferItem.deleteMany({});
  await prisma.storeTransfer.deleteMany({});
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

describe("Phase 12A Integration Tests (Live PostgreSQL)", () => {
  beforeAll(async () => {
    const dbMod = await import("@/shared/db/prisma");
    prisma = dbMod.prisma;

    const bootstrapMod = await import("@/app/api/v1/bootstrap/owner/route");
    postBootstrapOwnerRoute = bootstrapMod.POST;
    const loginMod = await import("@/app/api/v1/auth/login/route");
    postLoginRoute = loginMod.POST;
    const catMod = await import("@/app/api/v1/categories/route");
    postCategoriesRoute = catMod.POST;
    const unitsMod = await import("@/app/api/v1/units/route");
    getUnitsRoute = unitsMod.GET;
    const supMod = await import("@/app/api/v1/suppliers/route");
    postSuppliersRoute = supMod.POST;
    const prodMod = await import("@/app/api/v1/products/route");
    postProductsRoute = prodMod.POST;
    const purchMod = await import("@/app/api/v1/purchases/route");
    postPurchasesRoute = purchMod.POST;
    const custMod = await import("@/app/api/v1/customers/route");
    postCustomersRoute = custMod.POST;
    const saleMod = await import("@/app/api/v1/sales/route");
    postSalesRoute = saleMod.POST;
    const exportMod = await import("@/app/api/v1/reports/[reportType]/export/route");
    getReportExportRoute = exportMod.GET;
    const pnlPdfMod = await import("@/app/api/v1/reports/pnl/pdf/route");
    getPnlPdfRoute = pnlPdfMod.GET;
    const salePdfMod = await import("@/app/api/v1/sales/[id]/pdf/route");
    getSalePdfRoute = salePdfMod.GET;
    const waMod = await import("@/app/api/v1/whatsapp/outbox/route");
    getWhatsAppOutboxRoute = waMod.GET;
    postWhatsAppOutboxRoute = waMod.POST;
    const restockMod = await import("@/app/api/v1/inventory/restocking/route");
    getRestockingRoute = restockMod.GET;
    postRestockingRoute = restockMod.POST;
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("exports .xlsx & .pdf reports, logs WhatsApp outbox, calculates restocking velocity & creates Draft PO with RBAC", async () => {
    // 1. Bootstrap owner
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Growth Mart Retail",
          storeName: "Growth Mart Main",
          ownerName: "Vansh Owner",
          username: "owner12a",
          password: "Password@123",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const store = await prisma.store.findFirstOrThrow();
    const storeId = store.id;
    const ownerCookie = extractSessionCookie(bootRes);

    // Create CASHIER account to test RBAC denials
    const cashierPw = await hashPassword("Password@123");
    await prisma.user.create({
      data: {
        storeId,
        fullName: "Raju Cashier",
        username: "cashier12a",
        passwordHash: cashierPw,
        role: "CASHIER",
        isActive: true,
      },
    });
    const cashierLoginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier12a", password: "Password@123" },
      }),
    );
    expect(cashierLoginRes.status).toBe(200);
    const cashierCookie = extractSessionCookie(cashierLoginRes);

    // 2. Units, category, supplier, product (with preferredSupplierId & minStockLevel 25)
    const unitsJson = await (
      await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }))
    ).json();
    const units = unitsJson.data as Array<{ id: string; code: string }>;
    const pcsId = (units.find((u) => u.code === "pcs") ?? units[0])!.id;
    const boxId = (units.find((u) => u.code === "box") ?? units[1] ?? units[0])!.id;

    const catJson = await (
      await postCategoriesRoute(
        makeRequest("http://localhost:3000/api/v1/categories", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: { name: "Dairy & Snacks" },
        }),
      )
    ).json();
    const categoryId = catJson.data.id as string;

    const supJson = await (
      await postSuppliersRoute(
        makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: { name: "Amul Distributor", phone: "9811122233" },
        }),
      )
    ).json();
    const supplierId = supJson.data.id as string;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Amul Butter 500g",
          categoryId,
          preferredSupplierId: supplierId,
          sku: "AML-500",
          barcode: "8901262010016",
          baseUnitId: pcsId,
          defaultPurchaseUnitId: boxId,
          purchaseToBaseFactor: 10,
          defaultSaleUnitId: pcsId,
          saleToBaseFactor: 1,
          purchasePrice: "2300.00",
          mrp: "285.00",
          sellingPrice: "270.00",
          gstRate: "12.00",
          taxMode: "INCLUSIVE",
          minStockLevel: 25,
          trackBatches: true,
          trackExpiry: true,
        },
      }),
    );
    expect(prodRes.status).toBe(201);
    const prodId = (await prodRes.json()).data.id as string;

    // 3. Purchase 2 Boxes (= 20 pcs @ Rs. 230/pc) expiring in 3 days
    const soonExpiry = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const purchRes = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          supplierInvoiceNo: "AMUL-INV-1",
          items: [
            {
              productId: prodId,
              unitId: boxId,
              unitQty: "2",
              unitPrice: "2300.00",
              gstRate: "0.00",
              batchNumber: "AMUL-B3",
              expiryDate: soonExpiry,
            },
          ],
          initialPayment: { paymentMethod: "BANK_TRANSFER", amount: "4600.00" },
        },
      }),
    );
    expect(purchRes.status).toBe(201);

    // 4. Customer & Partial Cash + Udhaar Sale (8 pcs sold -> 12 pcs remain < minStock 25)
    const custJson = await (
      await postCustomersRoute(
        makeRequest("http://localhost:3000/api/v1/customers", "POST", {
          cookie: ownerCookie,
          idempotencyKey: randomUUID(),
          body: { name: "Mahesh Sharma", phone: "9822233344", creditLimit: "5000.00" },
        }),
      )
    ).json();
    const customerId = custJson.data.id as string;

    const saleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: prodId, unitId: pcsId, unitQty: "8", unitPrice: "270.00" }],
          payments: [{ paymentMethod: "CASH", amount: "1000.00" }],
          creditAmount: "1160.00",
        },
      }),
    );
    expect(saleRes.status).toBe(201);
    const saleId = (await saleRes.json()).data.id as string;

    // 5. Excel (.xlsx) & PDF Exporters + RBAC enforcement
    const xlsxRes = await getReportExportRoute(
      makeRequest("http://localhost:3000/api/v1/reports/sales/export?format=xlsx", "GET", {
        cookie: ownerCookie,
      }),
      { params: Promise.resolve({ reportType: "sales" }) },
    );
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get("content-type")).toContain("spreadsheetml.sheet");
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toContain("Report Data");
    expect(wb.getWorksheet("Report Data")!.rowCount).toBeGreaterThanOrEqual(2);

    const cashierProfitXlsxRes = await getReportExportRoute(
      makeRequest(
        "http://localhost:3000/api/v1/reports/product-profitability/export?format=xlsx",
        "GET",
        { cookie: cashierCookie },
      ),
      { params: Promise.resolve({ reportType: "product-profitability" }) },
    );
    expect(cashierProfitXlsxRes.status).toBe(403);

    const cashierPnlPdfRes = await getPnlPdfRoute(
      makeRequest("http://localhost:3000/api/v1/reports/pnl/pdf?preset=this_month", "GET", {
        cookie: cashierCookie,
      }),
    );
    expect(cashierPnlPdfRes.status).toBe(403);

    const ownerPnlPdfRes = await getPnlPdfRoute(
      makeRequest("http://localhost:3000/api/v1/reports/pnl/pdf?preset=this_month", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(ownerPnlPdfRes.status).toBe(200);
    expect(ownerPnlPdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await ownerPnlPdfRes.arrayBuffer()).subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const salePdfRes = await getSalePdfRoute(
      makeRequest(`http://localhost:3000/api/v1/sales/${saleId}/pdf`, "GET", {
        cookie: cashierCookie,
      }),
      { params: Promise.resolve({ id: saleId }) },
    );
    expect(salePdfRes.status).toBe(200);
    expect(Buffer.from(await salePdfRes.arrayBuffer()).subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // 6. WhatsApp Outbox (BILL_SHARE by Cashier, UDHAAR_REMINDER denied for Cashier & allowed for Owner)
    const waBillKey = randomUUID();
    const waBillRes = await postWhatsAppOutboxRoute(
      makeRequest("http://localhost:3000/api/v1/whatsapp/outbox", "POST", {
        cookie: cashierCookie,
        idempotencyKey: waBillKey,
        body: { messageType: "BILL_SHARE", saleId },
      }),
    );
    expect(waBillRes.status).toBe(201);
    const waBillJson = await waBillRes.json();
    expect(waBillJson.data.recipientPhone).toBe("919822233344");
    expect(waBillJson.data.status).toBe("QUEUED_LINK");
    expect(waBillJson.data.waMeUrl).toContain("https://wa.me/919822233344?text=");

    // Idempotent replay
    const waBillReplay = await postWhatsAppOutboxRoute(
      makeRequest("http://localhost:3000/api/v1/whatsapp/outbox", "POST", {
        cookie: cashierCookie,
        idempotencyKey: waBillKey,
        body: { messageType: "BILL_SHARE", saleId },
      }),
    );
    expect(waBillReplay.status).toBe(201);
    expect((await waBillReplay.json()).data.id).toBe(waBillJson.data.id);

    // Cashier gets 403 on Smart Restocking PO creation (lacks purchase:write)
    const restockCashierDenied = await postRestockingRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/restocking", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            { productId: prodId, unitId: boxId, orderedQty: "1", expectedUnitPrice: "2300.00" },
          ],
        },
      }),
    );
    expect(restockCashierDenied.status).toBe(403);

    const waReminderRes = await postWhatsAppOutboxRoute(
      makeRequest("http://localhost:3000/api/v1/whatsapp/outbox", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { messageType: "UDHAAR_REMINDER", customerId },
      }),
    );
    expect(waReminderRes.status).toBe(201);
    const waReminderJson = await waReminderRes.json();
    expect(waReminderJson.data.messageBody).toContain("1160.00");

    const outboxListRes = await getWhatsAppOutboxRoute(
      makeRequest(`http://localhost:3000/api/v1/whatsapp/outbox?customerId=${customerId}`, "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(outboxListRes.status).toBe(200);
    expect((await outboxListRes.json()).data).toHaveLength(2);

    // 7. Smart Restocking & Expiry Triage + 1-Click Draft PO
    const planRes = await getRestockingRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/restocking?leadDays=14", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(planRes.status).toBe(200);
    const plan = (await planRes.json()).data;
    expect(plan.summary.reorderSkuCount).toBe(1);
    expect(plan.supplierGroups).toHaveLength(1);
    expect(plan.supplierGroups[0].supplierId).toBe(supplierId);
    // Remaining 12 vs target 25 -> shortfall 13 base -> ceil(13 / 10 per box) = 2 boxes
    expect(plan.supplierGroups[0].items[0].suggestedPurchaseQty).toBe("2");
    expect(plan.expiringBatches).toHaveLength(1);
    expect(plan.expiringBatches[0].severity).toBe("CRITICAL_7D");

    // 1-click Draft PO
    const poRes = await postRestockingRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/restocking", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            {
              productId: prodId,
              unitId: boxId,
              orderedQty: "2",
              expectedUnitPrice: "2300.00",
            },
          ],
        },
      }),
    );
    expect(poRes.status).toBe(201);
    const poJson = await poRes.json();
    expect(poJson.data.status).toBe("DRAFT");
    expect(poJson.data.poNumber).toMatch(/^PO-/);

    // Re-query plan -> open Draft PO covers shortfall (12 + 20 = 32 >= 25)
    const afterPoPlan = (
      await (
        await getRestockingRoute(
          makeRequest("http://localhost:3000/api/v1/inventory/restocking?leadDays=14", "GET", {
            cookie: ownerCookie,
          }),
        )
      ).json()
    ).data;
    expect(afterPoPlan.summary.reorderSkuCount).toBe(0);
  });
});
