import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postVoiceInterpretRoute: (req: NextRequest) => Promise<Response>;
let postVoiceConfirmRoute: (req: NextRequest) => Promise<Response>;
let getVoiceHistoryRoute: (req: NextRequest) => Promise<Response>;
let postVoiceHistoryUndoRoute: (req: NextRequest) => Promise<Response>;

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

describe("Kirana Voice Integration Tests (Live PostgreSQL)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postVoiceInterpretRoute } = await import("@/app/api/v1/voice/interpret/route"));
    ({ POST: postVoiceConfirmRoute } = await import("@/app/api/v1/voice/confirm/route"));
    ({ GET: getVoiceHistoryRoute, POST: postVoiceHistoryUndoRoute } = await import(
      "@/app/api/v1/voice/history/route"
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

  it("enforces voice safety (low confidence, ambiguous catalog clarification, mandatory confirm, idempotency, DB pricing, audit trail & undo)", async () => {
    // 1. Setup store + products + stock + customer
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Voice Retail Store",
          storeName: "Voice Store Main",
          ownerName: "Owner Voice",
          username: "ownervoice",
          password: "Password@123",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    const unitsJson = await (
      await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }))
    ).json();
    const pktId = (unitsJson.data as Array<{ id: string; code: string }>).find((u) => u.code === "pkt")!.id;

    const catId = (
      await (
        await postCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/categories", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Snacks" },
          }),
        )
      ).json()
    ).data.id as string;

    const laysId = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Lays Classic Chips",
              categoryId: catId,
              sku: "LAYS-10",
              baseUnitId: pktId,
              defaultPurchaseUnitId: pktId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pktId,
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

    const kurkureId = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Kurkure Masala Chips",
              categoryId: catId,
              sku: "KURK-10",
              baseUnitId: pktId,
              defaultPurchaseUnitId: pktId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pktId,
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
        body: { productId: laysId, unitId: pktId, qty: "20", unitCost: "8.00" },
      }),
    );
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: kurkureId, unitId: pktId, qty: "15", unitCost: "8.00" },
      }),
    );

    const rahulId = (
      await (
        await postCustomersRoute(
          makeRequest("http://localhost:3000/api/v1/customers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Rahul Verma", phone: "9811122334", creditLimit: "2000.00" },
          }),
        )
      ).json()
    ).data.id as string;

    // Give Rahul an initial Udhaar sale of ₹300 (30 pkts of Kurkure = 300? Wait: we have 15 pkts Kurkure -> sell 10 Kurkure = ₹100? Let's sell 10 Lays + 15 Kurkure? Or let's open more stock or give Rahul ₹250 Udhaar via Lays+Kurkure? Wait let's sell 15 Kurkure = ₹150 + opening or just sell 10 Lays (₹100) -> Wait we want Rahul to pay ₹200? Let's add 30 opening stock first? Can't add opening stock twice! Let's just create 1 more product Chocolate ₹100 so Rahul buys 3 Chocolate = ₹300 on Udhaar!)
    const chocoId = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Dairy Milk Chocolate",
              categoryId: catId,
              sku: "CHOCO-100",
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
        )
      ).json()
    ).data.id as string;
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: chocoId, unitId: pktId, qty: "10", unitCost: "80.00" },
      }),
    );

    // Rahul initial Udhaar sale = ₹300
    await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: rahulId,
          items: [{ productId: chocoId, unitId: pktId, unitQty: "3" }],
          payments: [],
          creditAmount: "300.00",
        },
      }),
    );

    // 2. Low-confidence recognition rejection
    const lowConfRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie: ownerCookie,
        body: { transcript: "do chips", locale: "hinglish", recognitionConfidence: 0.32 },
      }),
    );
    expect(lowConfRes.status).toBe(200);
    expect((await lowConfRes.json()).data.status).toBe("LOW_CONFIDENCE");

    // 3. Ambiguous product clarification ("Do ten wale chips add karo" matches both Lays ₹10 and Kurkure ₹10!)
    const ambRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie: ownerCookie,
        body: { transcript: "Do ten wale chips add karo.", locale: "hinglish", recognitionConfidence: 0.92 },
      }),
    );
    const amb = (await ambRes.json()).data;
    expect(amb.status).toBe("NEEDS_CLARIFICATION");
    expect(amb.resolvedItems[0].candidates.length).toBeGreaterThanOrEqual(2);
    // Zero automatic sale created yet
    expect(await prisma.sale.count({ where: { storeId: store.id } })).toBe(1);

    // User clarifies Lays Classic Chips & confirms -> DB price (₹10 x 2 = ₹20) + AuditLog recorded + Idempotent
    const saleConfirmKey = randomUUID();
    const saleExecRes = await postVoiceConfirmRoute(
      makeRequest("http://localhost:3000/api/v1/voice/confirm", "POST", {
        cookie: ownerCookie,
        idempotencyKey: saleConfirmKey,
        body: {
          voiceLogId: amb.voiceLogId,
          action: "CONFIRM",
          intentOverride: "CREATE_SALE",
          paymentMode: "CASH",
          items: [{ productId: laysId, unitId: pktId, unitQty: 2 }],
        },
      }),
    );
    expect(saleExecRes.status).toBe(200);
    const saleExec = (await saleExecRes.json()).data;
    expect(saleExec.status).toBe("EXECUTED");
    expect(saleExec.data.grandTotal).toBe("20.00");
    expect(saleExec.canUndo).toBe(true);

    // Duplicate confirm replay does NOT create another sale
    const saleReplay = await postVoiceConfirmRoute(
      makeRequest("http://localhost:3000/api/v1/voice/confirm", "POST", {
        cookie: ownerCookie,
        idempotencyKey: saleConfirmKey,
        body: {
          voiceLogId: amb.voiceLogId,
          action: "CONFIRM",
          intentOverride: "CREATE_SALE",
        },
      }),
    );
    expect(saleReplay.status).toBe(200);
    expect(await prisma.sale.count({ where: { storeId: store.id } })).toBe(2);

    // 4. Customer credit clarification ("Rahul ke khate mein 100 rupaye jodo.") -> never creates arbitrary balance without items
    const creditClarifyRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie: ownerCookie,
        body: { transcript: "Rahul ke khate mein 100 rupaye jodo.", locale: "hinglish" },
      }),
    );
    expect((await creditClarifyRes.json()).data.status).toBe("NEEDS_CLARIFICATION");

    // 5. Customer repayment ("Rahul ne 200 rupaye diye.") -> AWAITING_CONFIRMATION -> Confirm -> ₹100 remaining
    const repayInterpRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie: ownerCookie,
        body: { transcript: "Rahul ne 200 rupaye diye.", locale: "hinglish" },
      }),
    );
    const repayInterp = (await repayInterpRes.json()).data;
    expect(repayInterp.status).toBe("AWAITING_CONFIRMATION");
    expect(repayInterp.resolvedCustomer.id).toBe(rahulId);

    const repayExecRes = await postVoiceConfirmRoute(
      makeRequest("http://localhost:3000/api/v1/voice/confirm", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { voiceLogId: repayInterp.voiceLogId, action: "CONFIRM" },
      }),
    );
    expect(repayExecRes.status).toBe(200);
    const rahulAfter = await prisma.customer.findUniqueOrThrow({ where: { id: rahulId } });
    expect(rahulAfter.currentBalance.toFixed(2)).toBe("100.00");

    // 6. Expense via Voice ("Aaj 500 rupaye electricity expense.") + Undo (never deletes Expense!)
    const expInterp = (
      await (
        await postVoiceInterpretRoute(
          makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
            cookie: ownerCookie,
            body: { transcript: "Aaj 500 rupaye electricity expense.", locale: "hinglish" },
          }),
        )
      ).json()
    ).data;
    expect(expInterp.status).toBe("AWAITING_CONFIRMATION");
    expect(expInterp.resolvedExpenseCategory.code).toBe("ELECTRICITY");

    const expExec = (
      await (
        await postVoiceConfirmRoute(
          makeRequest("http://localhost:3000/api/v1/voice/confirm", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { voiceLogId: expInterp.voiceLogId, action: "CONFIRM" },
          }),
        )
      ).json()
    ).data;
    expect(expExec.status).toBe("EXECUTED");
    expect(expExec.executedEntityType).toBe("EXPENSE");

    const undoRes = await postVoiceHistoryUndoRoute(
      makeRequest("http://localhost:3000/api/v1/voice/history", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { voiceLogId: expExec.voiceLogId },
      }),
    );
    expect(undoRes.status).toBe(200);
    const voidedExp = await prisma.expense.findUniqueOrThrow({
      where: { id: expExec.executedEntityId },
    });
    expect(voidedExp.status).toBe("VOIDED");

    // 7. Read-only Query ("Aaj kitni sale hui?")
    const salesQueryRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie: ownerCookie,
        body: { transcript: "Aaj kitni sale hui?", locale: "hi-IN" },
      }),
    );
    const salesQuery = (await salesQueryRes.json()).data;
    expect(salesQuery.status).toBe("EXECUTED");
    expect(salesQuery.readOnlyResult.todayNetRevenue).toBe("320.00");

    // 8. Audit trail & Voice history verification
    const voiceAudits = await prisma.auditLog.findMany({
      where: { storeId: store.id, action: "VOICE_COMMAND_EXECUTED" },
    });
    expect(voiceAudits.length).toBeGreaterThanOrEqual(4);

    const histRes = await getVoiceHistoryRoute(
      makeRequest("http://localhost:3000/api/v1/voice/history", "GET", { cookie: ownerCookie }),
    );
    expect(histRes.status).toBe(200);
    expect((await histRes.json()).data.length).toBeGreaterThanOrEqual(5);
  });
});
