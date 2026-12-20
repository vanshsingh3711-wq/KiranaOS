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
let verifyIntegrity: typeof import("@/modules/accounting/reconciliation.service").verifyIntegrity;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let patchProductByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSalesReturnsRoute: (req: NextRequest) => Promise<Response>;
let postInventoryAdjustmentRoute: (req: NextRequest) => Promise<Response>;
let postStockCountsRoute: (req: NextRequest) => Promise<Response>;
let patchStockCountItemsRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postApproveStockCountRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postVoiceInterpretRoute: (req: NextRequest) => Promise<Response>;
let postVoiceConfirmRoute: (req: NextRequest) => Promise<Response>;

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

describe("Smart Weigh & Sell Loose Products Live PostgreSQL Acceptance Suite", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ verifyIntegrity } = await import("@/modules/accounting/reconciliation.service"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ PATCH: patchProductByIdRoute } = await import("@/app/api/v1/products/[id]/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSalesReturnsRoute } = await import("@/app/api/v1/sales-returns/route"));
    ({ POST: postInventoryAdjustmentRoute } = await import(
      "@/app/api/v1/inventory/adjustments/route"
    ));
    ({ POST: postStockCountsRoute } = await import("@/app/api/v1/inventory/stock-counts/route"));
    ({ PATCH: patchStockCountItemsRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/[id]/items/route"
    ));
    ({ POST: postApproveStockCountRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/[id]/approve/route"
    ));
    ({ POST: postVoiceInterpretRoute } = await import("@/app/api/v1/voice/interpret/route"));
    ({ POST: postVoiceConfirmRoute } = await import("@/app/api/v1/voice/confirm/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("handles loose weight/volume configuration, bulk purchase inward, 750g/250ml sales, duplicate guard, voice, returns, wastage, reconciliation, price history, and 7/7 integrity", async () => {
    // 1. Bootstrap Store
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Loose Kirana Mart",
          storeName: "Ganesh Grains & Oil",
          ownerName: "Ramesh Owner",
          username: "looseowner",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const cookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie,
        body: { name: "Loose Staples" },
      }),
    );
    const categoryId = (await catRes.json()).data.id as string;

    const units = (
      await (await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie }))).json()
    ).data as Array<{ id: string; code: string; measurementType: string }>;
    const kgUnit = units.find((u) => u.code === "kg")!;
    const gUnit = units.find((u) => u.code === "g")!;
    const lUnit = units.find((u) => u.code === "L")!;
    const mlUnit = units.find((u) => u.code === "ml")!;
    expect(kgUnit.measurementType).toBe("MASS");
    expect(gUnit.measurementType).toBe("MASS");
    expect(lUnit.measurementType).toBe("VOLUME");
    expect(mlUnit.measurementType).toBe("VOLUME");

    // 2. Reject mixing Mass (kg) and Volume (L) without explicit flag
    const mixedFailRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Mixed Invalid Oil",
          sku: "MIX-01",
          categoryId,
          baseUnitId: kgUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: lUnit.id,
          saleToBaseFactor: 1,
          purchasePrice: "100.00",
          mrp: "120.00",
          sellingPrice: "110.00",
          gstRate: "0.00",
        },
      }),
    );
    expect(mixedFailRes.status).toBe(422);

    // 3. Create loose products: Toor Dal (base=g integer, buy/sell=kg @ ₹140/kg) & Mustard Oil (base=ml, buy/sell=L @ ₹180/L)
    const dalRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Toor Dal Loose",
          searchAliases: "toor dal, arhar dal",
          sku: "DAL-TOOR",
          categoryId,
          baseUnitId: gUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: kgUnit.id,
          saleToBaseFactor: 1000,
          purchasePrice: "110.00",
          mrp: "150.00",
          sellingPrice: "140.00",
          gstRate: "0.00",
          minStockLevel: "5000", // 5 kg in grams
          measurementType: "MASS",
          isLoose: true,
        },
      }),
    );
    expect(dalRes.status).toBe(201);
    const dal = (await dalRes.json()).data;
    expect(dal.isLoose).toBe(true);
    expect(dal.measurementType).toBe("MASS");

    const oilRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Mustard Oil Loose",
          sku: "OIL-MUST",
          categoryId,
          baseUnitId: mlUnit.id,
          defaultPurchaseUnitId: lUnit.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: lUnit.id,
          saleToBaseFactor: 1000,
          purchasePrice: "140.00",
          mrp: "190.00",
          sellingPrice: "180.00",
          gstRate: "0.00",
          minStockLevel: "2000",
          measurementType: "VOLUME",
          isLoose: true,
        },
      }),
    );
    expect(oilRes.status).toBe(201);
    const oil = (await oilRes.json()).data;

    // Seed Sugar, Haldi, and 2 Rice SKUs for Voice commands ("Ek kilo chini", "250 gram haldi", ambiguous "chawal")
    for (const extra of [
      { name: "Chini Sugar Loose", aliases: "chini, sugar, sakhar", sku: "SUGAR-LOOSE", price: "48.00" },
      { name: "Haldi Powder Loose", aliases: "haldi, turmeric", sku: "HALDI-LOOSE", price: "240.00" },
      { name: "Basmati Rice Loose", aliases: "chawal, rice", sku: "RICE-BAS", price: "120.00" },
      { name: "Sona Masoori Rice Loose", aliases: "chawal, rice", sku: "RICE-SONA", price: "70.00" },
    ]) {
      const r = await postProductsRoute(
        makeRequest("http://localhost:3000/api/v1/products", "POST", {
          cookie,
          idempotencyKey: randomUUID(),
          body: {
            name: extra.name,
            searchAliases: extra.aliases,
            sku: extra.sku,
            categoryId,
            baseUnitId: gUnit.id,
            defaultPurchaseUnitId: kgUnit.id,
            purchaseToBaseFactor: 1000,
            defaultSaleUnitId: kgUnit.id,
            saleToBaseFactor: 1000,
            purchasePrice: "40.00",
            mrp: extra.price,
            sellingPrice: extra.price,
            gstRate: "0.00",
            measurementType: "MASS",
            isLoose: true,
          },
        }),
      );
      expect(r.status).toBe(201);
    }

    // 4. Bulk Purchase Inward: 50 kg Toor Dal (= 50,000 g) & 20 L Mustard Oil (= 20,000 ml)
    const supRes = await postSuppliersRoute(
      makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: { name: "Maharashtra Grain Mandi" },
      }),
    );
    const supplierId = (await supRes.json()).data.id as string;

    const purRes = await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId,
          items: [
            { productId: dal.id, unitId: kgUnit.id, unitQty: "50", unitPrice: "110.00", gstRate: "0" },
            { productId: oil.id, unitId: lUnit.id, unitQty: "20", unitPrice: "140.00", gstRate: "0" },
          ],
        },
      }),
    );
    expect(purRes.status).toBe(201);

    const dalAfterPurchase = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfterPurchase.onHandQty)).toBe(50000); // 50 kg = 50,000 g

    // 5. Weight Sale: 750 g (0.750 kg) Toor Dal @ ₹140/kg = ₹105.00 + Idempotency Duplicate Prevention
    const saleKey = randomUUID();
    const sale750Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie,
        idempotencyKey: saleKey,
        body: {
          action: "COMPLETE",
          items: [{ productId: dal.id, unitId: kgUnit.id, unitQty: "0.750", unitPrice: "140.00" }],
          payments: [{ paymentMethod: "CASH", amount: "105.00" }],
          creditAmount: "0.00",
        },
      }),
    );
    expect(sale750Res.status).toBe(201);
    const sale750 = (await sale750Res.json()).data;
    expect(sale750.grandTotal).toBe("105.00");

    // Duplicate replay with same Idempotency-Key returns same sale without deducting again
    const replayRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie,
        idempotencyKey: saleKey,
        body: {
          action: "COMPLETE",
          items: [{ productId: dal.id, unitId: kgUnit.id, unitQty: "0.750", unitPrice: "140.00" }],
          payments: [{ paymentMethod: "CASH", amount: "105.00" }],
          creditAmount: "0.00",
        },
      }),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("X-Idempotent-Replay")).toBe("true");

    const dalAfter750 = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfter750.onHandQty)).toBe(49250); // 49.250 kg!

    // 6. Udhaar Volume Sale (250 ml = 0.250 L Mustard Oil @ ₹180/L = ₹45.00)
    const custRes = await postCustomersRoute(
      makeRequest("http://localhost:3000/api/v1/customers", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: { name: "Suresh Buyer" },
      }),
    );
    const customerId = (await custRes.json()).data.id as string;

    const oilSaleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId,
          items: [{ productId: oil.id, unitId: lUnit.id, unitQty: "0.250", unitPrice: "180.00" }],
          payments: [],
          creditAmount: "45.00",
        },
      }),
    );
    expect(oilSaleRes.status).toBe(201);
    expect((await oilSaleRes.json()).data.grandTotal).toBe("45.00");

    // 7. Partial / Insufficient Stock Guard (try selling 60 kg when 49.25 kg remains)
    const overSellRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          items: [{ productId: dal.id, unitId: kgUnit.id, unitQty: "60.000", unitPrice: "140.00" }],
          payments: [{ paymentMethod: "CASH", amount: "8400.00" }],
          creditAmount: "0.00",
        },
      }),
    );
    expect(overSellRes.status).toBe(422);

    // 8. Partial Sales Return (250 g returned -> ₹35.00 Cash refund & stock back to 49,500 g = 49.500 kg)
    const saleItemId = sale750.items[0].id as string;
    const returnRes = await postSalesReturnsRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: sale750.id,
          refundMode: "CASH",
          reason: "Customer returned 250g excess dal",
          items: [{ saleItemId, unitId: kgUnit.id, qty: "0.250" }],
        },
      }),
    );
    expect(returnRes.status).toBe(201);
    expect((await returnRes.json()).data.totalRefundAmount).toBe("35.00");

    const dalAfterReturn = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfterReturn.onHandQty)).toBe(49500); // 49.500 kg

    // 9. Wastage & Spillage (500 g DAMAGE_WRITE_OFF -> stock becomes 49,000 g = 49.000 kg)
    const wasteRes = await postInventoryAdjustmentRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: dal.id,
          movementType: "DAMAGE_WRITE_OFF",
          unitId: gUnit.id,
          qty: "500",
          reason: "Torn sack spillage",
        },
      }),
    );
    expect(wasteRes.status).toBe(201);
    const dalAfterWaste = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfterWaste.onHandQty)).toBe(49000);

    // 10. Physical Stock Count Reconciliation (48,800 g counted -> -200 g variance loss)
    const countRes = await postStockCountsRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/stock-counts", "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: { scopeType: "CUSTOM", productIds: [dal.id], notes: "Evening loose count" },
      }),
    );
    expect(countRes.status).toBe(201);
    const countId = (await countRes.json()).data.id as string;

    await patchStockCountItemsRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${countId}/items`, "PATCH", {
        cookie,
        body: { items: [{ productId: dal.id, countedQty: "48800" }] },
      }),
      { params: Promise.resolve({ id: countId }) },
    );

    const approveCountRes = await postApproveStockCountRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${countId}/approve`, "POST", {
        cookie,
        idempotencyKey: randomUUID(),
        body: { notes: "Reconcile 200g moisture shrinkage" },
      }),
      { params: Promise.resolve({ id: countId }) },
    );
    expect(approveCountRes.status).toBe(200);
    const dalAfterReconcile = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfterReconcile.onHandQty)).toBe(48800);

    // 11. Voice Loose-Weight Resolution ("750 gram toor dal", "Ek kilo chini", "250 gram haldi", & ambiguous "Aadha kilo chawal")
    const voiceAmbiguousRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie,
        body: { transcript: "Aadha kilo chawal", locale: "hinglish" },
      }),
    );
    expect(voiceAmbiguousRes.status).toBe(200);
    const voiceAmbiguous = (await voiceAmbiguousRes.json()).data;
    expect(voiceAmbiguous.status).toBe("NEEDS_CLARIFICATION");
    expect(voiceAmbiguous.resolvedItems[0].candidates.length).toBeGreaterThanOrEqual(2);

    const voiceDalRes = await postVoiceInterpretRoute(
      makeRequest("http://localhost:3000/api/v1/voice/interpret", "POST", {
        cookie,
        body: { transcript: "750 gram toor dal cash mein", locale: "hinglish" },
      }),
    );
    const voiceDal = (await voiceDalRes.json()).data;
    expect(voiceDal.status).toBe("AWAITING_CONFIRMATION");
    expect(voiceDal.resolvedItems[0].qty).toBe(0.75); // scaled 750 g -> 0.750 kg!
    expect(voiceDal.salePreview.grandTotal).toBe("105.00");

    const voiceConfirmRes = await postVoiceConfirmRoute(
      makeRequest("http://localhost:3000/api/v1/voice/confirm", "POST", {
        cookie,
        idempotencyKey: voiceDal.voiceLogId,
        body: { voiceLogId: voiceDal.voiceLogId, action: "CONFIRM" },
      }),
    );
    expect(voiceConfirmRes.status).toBe(200);

    const dalAfterVoice = await prisma.inventoryBalance.findUniqueOrThrow({
      where: { storeId_productId: { storeId: store.id, productId: dal.id } },
    });
    expect(Number(dalAfterVoice.onHandQty)).toBe(48050); // 48,800 - 750 = 48,050 g

    // 12. Historical Price Preservation after Product Price Change (₹140 -> ₹165)
    const pricePatchRes = await patchProductByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/products/${dal.id}`, "PATCH", {
        cookie,
        body: {
          name: "Toor Dal Loose",
          searchAliases: "toor dal, arhar dal",
          sku: "DAL-TOOR",
          categoryId,
          baseUnitId: gUnit.id,
          defaultPurchaseUnitId: kgUnit.id,
          purchaseToBaseFactor: 1000,
          defaultSaleUnitId: kgUnit.id,
          saleToBaseFactor: 1000,
          purchasePrice: "110.00",
          mrp: "175.00",
          sellingPrice: "165.00",
          gstRate: "0.00",
          minStockLevel: "5000",
          measurementType: "MASS",
          isLoose: true,
        },
      }),
      { params: Promise.resolve({ id: dal.id }) },
    );
    expect(pricePatchRes.status).toBe(200);

    const historicalLine = await prisma.saleItem.findUniqueOrThrow({ where: { id: saleItemId } });
    expect(historicalLine.unitPrice.toFixed(2)).toBe("140.00");
    expect(historicalLine.lineTotal.toFixed(2)).toBe("105.00");

    // 13. All 7 Financial & Inventory Reconciliation Checks Pass!
    const integrity = await verifyIntegrity(store.id);
    expect(integrity.ok).toBe(true);
    expect(integrity.passedCount).toBe(7);
    expect(integrity.checks.every((c) => c.passed)).toBe(true);
  });
});
