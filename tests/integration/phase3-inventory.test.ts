import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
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
let getProductByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let patchProductByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;

let getBalancesRoute: (req: NextRequest) => Promise<Response>;
let getMovementsRoute: (req: NextRequest) => Promise<Response>;
let getBatchesRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postAdjustmentRoute: (req: NextRequest) => Promise<Response>;
let getStockCountsRoute: (req: NextRequest) => Promise<Response>;
let postStockCountsRoute: (req: NextRequest) => Promise<Response>;
let getStockCountByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let patchStockCountItemsRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let postApproveStockCountRoute: (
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

describe("Phase 3 live PostgreSQL integration (Inventory Ledger, FEFO Batches, Adjustments, Stock Counts, GL)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ GET: getProductByIdRoute, PATCH: patchProductByIdRoute } = await import(
      "@/app/api/v1/products/[id]/route"
    ));

    ({ GET: getBalancesRoute } = await import("@/app/api/v1/inventory/balances/route"));
    ({ GET: getMovementsRoute } = await import("@/app/api/v1/inventory/movements/route"));
    ({ GET: getBatchesRoute } = await import("@/app/api/v1/inventory/batches/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postAdjustmentRoute } = await import("@/app/api/v1/inventory/adjustments/route"));
    ({ GET: getStockCountsRoute, POST: postStockCountsRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/route"
    ));
    ({ GET: getStockCountByIdRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/[id]/route"
    ));
    ({ PATCH: patchStockCountItemsRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/[id]/items/route"
    ));
    ({ POST: postApproveStockCountRoute } = await import(
      "@/app/api/v1/inventory/stock-counts/[id]/approve/route"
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

  async function seedStoreProductsAndStaff() {
    const bootstrapRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase3 Kirana Enterprises",
          storeName: "Ganesh General Store",
          ownerName: "Ganesh Patil",
          username: "owner1",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootstrapRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootstrapRes);
    const store = await prisma.store.findFirstOrThrow();
    const storeId = store.id;

    const passwordHash = await hashPassword("StaffPassword!23");
    await prisma.user.createMany({
      data: [
        {
          storeId,
          fullName: "Cashier Raju",
          username: "cashier1",
          passwordHash,
          role: "CASHIER",
        },
        {
          storeId,
          fullName: "Inventory Vikram",
          username: "invmgr1",
          passwordHash,
          role: "INVENTORY_MANAGER",
        },
      ],
    });

    const loginCashier = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier1", password: "StaffPassword!23" },
      }),
    );
    const cashierCookie = extractSessionCookie(loginCashier);

    const loginInvMgr = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "invmgr1", password: "StaffPassword!23" },
      }),
    );
    const invMgrCookie = extractSessionCookie(loginInvMgr);

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Groceries & Dairy" },
      }),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
    const pcsUnitId = units.find((u) => u.code === "pcs")!.id;
    const pktUnitId = units.find((u) => u.code === "pkt")!.id;
    const cartonUnitId = units.find((u) => u.code === "ctn")!.id;
    const boxUnitId = units.find((u) => u.code === "box")!.id;

    // Product 1: Maggi Noodles (PCS base, CARTON purchase = 24 PCS)
    const maggiRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Maggi Masala 70g",
          sku: "MAGGI-70G",
          barcode: "8901058000101",
          categoryId: catId,
          baseUnitId: pcsUnitId,
          defaultPurchaseUnitId: cartonUnitId,
          purchaseToBaseFactor: 24,
          defaultSaleUnitId: pcsUnitId,
          saleToBaseFactor: 1,
          purchasePrice: "240.00",
          mrp: "14.00",
          sellingPrice: "13.50",
          minStockLevel: 20,
          trackBatches: false,
          trackExpiry: false,
        },
      }),
    );
    expect(maggiRes.status).toBe(201);
    const maggi = (await maggiRes.json()).data;

    // Product 2: Amul Gold Milk (PKT base, batch & expiry tracked)
    const milkRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Amul Gold Milk 500ml",
          sku: "AMUL-GOLD-500",
          categoryId: catId,
          baseUnitId: pktUnitId,
          defaultPurchaseUnitId: pktUnitId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pktUnitId,
          saleToBaseFactor: 1,
          purchasePrice: "30.00",
          mrp: "34.00",
          sellingPrice: "34.00",
          minStockLevel: 6,
          trackBatches: true,
          trackExpiry: true,
        },
      }),
    );
    expect(milkRes.status).toBe(201);
    const milk = (await milkRes.json()).data;

    return {
      storeId,
      ownerCookie,
      cashierCookie,
      invMgrCookie,
      catId,
      pcsUnitId,
      pktUnitId,
      cartonUnitId,
      boxUnitId,
      maggi,
      milk,
    };
  }

  it("handles unit-converted opening stock, idempotent replay, locks baseUnitId, and balances GL", async () => {
    const ctx = await seedStoreProductsAndStaff();

    // Record 2 CARTON (= 48 PCS) opening stock @ ₹240/CARTON (= ₹480 total, ₹10/PCS)
    const openKey = randomUUID();
    const openPayload = {
      productId: ctx.maggi.id,
      unitId: ctx.cartonUnitId,
      qty: "2",
      unitCost: "240.00",
      notes: "Initial shelf + storeroom count",
    };

    const res1 = await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: openKey,
        body: openPayload,
      }),
    );
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.data.qtyDeltaBase).toBe("48.000");
    expect(body1.data.balanceAfterBase).toBe("48.000");
    expect(body1.data.weightedAvgCostAfter).toBe("10.000000");
    expect(body1.data.assetValueAfter).toBe("480.00");
    expect(body1.data.journalEntryNumber).toMatch(/^JRN-/);

    // Replay same Idempotency-Key -> no duplicate stock movement
    const resReplay = await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: openKey,
        body: openPayload,
      }),
    );
    expect(resReplay.status).toBe(201);
    expect(resReplay.headers.get("X-Idempotent-Replay")).toBe("true");

    // Verify Product detail shows isBaseUnitLocked = true and changing baseUnitId fails 422 UNIT_LOCKED
    const prodDetailRes = await getProductByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/products/${ctx.maggi.id}`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: ctx.maggi.id }) },
    );
    const prodDetail = (await prodDetailRes.json()).data;
    expect(prodDetail.isBaseUnitLocked).toBe(true);

    const lockFailRes = await patchProductByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/products/${ctx.maggi.id}`, "PATCH", {
        cookie: ctx.ownerCookie,
        body: {
          name: "Maggi Masala 70g",
          sku: "MAGGI-70G",
          categoryId: ctx.catId,
          baseUnitId: ctx.boxUnitId,
          defaultPurchaseUnitId: ctx.boxUnitId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: ctx.boxUnitId,
          saleToBaseFactor: 1,
          purchasePrice: "240.00",
          mrp: "14.00",
          sellingPrice: "13.50",
        },
      }),
      { params: Promise.resolve({ id: ctx.maggi.id }) },
    );
    expect(lockFailRes.status).toBe(422);
    expect((await lockFailRes.json()).error.code).toBe("UNIT_LOCKED");

    const integrity = await verifyInventoryIntegrity(prisma, ctx.storeId);
    expect(integrity.ok).toBe(true);
    expect(integrity.totals.sumInventoryAsset).toBe("480.00");
    expect(integrity.totals.glAccount1300Balance).toBe("480.00");
  });

  it("enforces FEFO batch depletion, cost redaction for CASHIER, and prevents concurrent negative stock", async () => {
    const ctx = await seedStoreProductsAndStaff();

    // Receive Batch B-LATE (expiry 2026-12-28) of 10 PKT, then Batch B-EARLY (expiry 2026-12-20) of 5 PKT
    const rLate = await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.milk.id,
          unitId: ctx.pktUnitId,
          qty: "10",
          unitCost: "30.00",
          batchNumber: "B-LATE",
          expiryDate: "2026-12-28",
        },
      }),
    );
    expect(rLate.status).toBe(201);

    const rEarly = await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.milk.id,
          unitId: ctx.pktUnitId,
          qty: "5",
          unitCost: "30.00",
          batchNumber: "B-EARLY",
          expiryDate: "2026-12-20",
        },
      }),
    );
    expect(rEarly.status).toBe(201);

    // CASHIER can read balances/movements/batches with cost fields stripped, and gets 403 on adjustments
    const cashierBalRes = await getBalancesRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/balances", "GET", {
        cookie: ctx.cashierCookie,
      }),
    );
    expect(cashierBalRes.status).toBe(200);
    const cashierBalData = (await cashierBalRes.json()).data;
    expect(cashierBalData.summary.totalAssetValue).toBeUndefined();
    const milkBal = cashierBalData.items.find(
      (i: { productId: string }) => i.productId === ctx.milk.id,
    );
    expect(milkBal.onHandQty).toBe("15.000");
    expect(milkBal.weightedAvgCost).toBeUndefined();
    expect(milkBal.inventoryAssetValue).toBeUndefined();

    const cashierAdjFail = await postAdjustmentRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
        cookie: ctx.cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.milk.id,
          movementType: "DAMAGE_WRITE_OFF",
          qty: "1",
          reason: "Unauthorized cashier writeoff attempt",
        },
      }),
    );
    expect(cashierAdjFail.status).toBe(403);

    // Deduct 7 PKT -> FEFO consumes all 5 PKT from B-EARLY + 2 PKT from B-LATE (leaving 8 PKT in B-LATE)
    const writeOffRes = await postAdjustmentRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.milk.id,
          movementType: "DAMAGE_WRITE_OFF",
          qty: "7",
          reason: "Leaking milk crate in cold box",
        },
      }),
    );
    expect(writeOffRes.status).toBe(201);
    const writeOffData = (await writeOffRes.json()).data;
    expect(writeOffData.movementIds).toHaveLength(2);
    expect(writeOffData.balanceAfterBase).toBe("8.000");
    expect(writeOffData.assetValueAfter).toBe("240.00");

    const batchesRes = await getBatchesRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/batches?productId=${ctx.milk.id}&includeZero=true`, "GET", {
        cookie: ctx.ownerCookie,
      }),
    );
    const batches = (await batchesRes.json()).data.items as Array<{
      batchNumber: string;
      remainingQty: string;
    }>;
    expect(batches.find((b) => b.batchNumber === "B-EARLY")?.remainingQty).toBe("0.000");
    expect(batches.find((b) => b.batchNumber === "B-LATE")?.remainingQty).toBe("8.000");

    // Concurrent race: two simultaneous 6-PKT deductions against 8.000 remaining -> 1 succeeds, 1 fails 422
    const [raceA, raceB] = await Promise.all([
      postAdjustmentRoute(
        makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
          cookie: ctx.invMgrCookie,
          idempotencyKey: randomUUID(),
          body: {
            productId: ctx.milk.id,
            movementType: "ADJUSTMENT_OUT",
            qty: "6",
            reason: "Concurrent deduction A",
          },
        }),
      ),
      postAdjustmentRoute(
        makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
          cookie: ctx.invMgrCookie,
          idempotencyKey: randomUUID(),
          body: {
            productId: ctx.milk.id,
            movementType: "ADJUSTMENT_OUT",
            qty: "6",
            reason: "Concurrent deduction B",
          },
        }),
      ),
    ]);

    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 422]);

    const movRes = await getMovementsRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/movements?productId=${ctx.milk.id}`, "GET", {
        cookie: ctx.ownerCookie,
      }),
    );
    expect((await movRes.json()).data.length).toBe(5); // 2 opening + 2 split FEFO + 1 concurrent winner

    const integrity = await verifyInventoryIntegrity(prisma, ctx.storeId);
    expect(integrity.ok).toBe(true);
    expect(integrity.totals.sumInventoryAsset).toBe("60.00"); // 2.000 PKT @ ₹30.00
  });

  it("reconciles StockCount against live balance (not stale snapshot) and enforces approval role", async () => {
    const ctx = await seedStoreProductsAndStaff();

    // Opening stock: Maggi = 48 PCS @ ₹10.00, Milk = 2 PKT @ ₹30.00 (batch B1)
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: { productId: ctx.maggi.id, unitId: ctx.cartonUnitId, qty: "2", unitCost: "240.00" },
      }),
    );
    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.milk.id,
          unitId: ctx.pktUnitId,
          qty: "2",
          unitCost: "30.00",
          batchNumber: "B1",
          expiryDate: "2026-12-30",
        },
      }),
    );

    // Start FULL stock count -> Snapshot Maggi = 48.000, Milk = 2.000
    const createCountRes = await postStockCountsRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/stock-counts", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: { scopeType: "FULL", notes: "Evening physical verification" },
      }),
    );
    expect(createCountRes.status).toBe(201);
    const sessionId = (await createCountRes.json()).data.id as string;

    const listCountsRes = await getStockCountsRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/stock-counts", "GET", {
        cookie: ctx.invMgrCookie,
      }),
    );
    expect((await listCountsRes.json()).data).toHaveLength(1);

    // Simulate concurrent deduction while count is open: -3 PCS Maggi -> live Maggi = 45.000
    const midSaleRes = await postAdjustmentRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/adjustments", "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {
          productId: ctx.maggi.id,
          movementType: "ADJUSTMENT_OUT",
          qty: "3",
          reason: "Counter pack taken during count",
        },
      }),
    );
    expect(midSaleRes.status).toBe(201);

    // Save counted quantities: Maggi = 44.000 (live diff -1.000, NOT -4.000), Milk = 5.000 (+3.000)
    const patchItemsRes = await patchStockCountItemsRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${sessionId}/items`, "PATCH", {
        cookie: ctx.invMgrCookie,
        body: {
          items: [
            { productId: ctx.maggi.id, countedQty: "44", notes: "1 broken pack" },
            { productId: ctx.milk.id, countedQty: "5", notes: "Found 3 spare packets" },
          ],
        },
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(patchItemsRes.status).toBe(200);

    // INVENTORY_MANAGER lacks inventory:approve_count -> 403
    const invMgrApproveFail = await postApproveStockCountRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${sessionId}/approve`, "POST", {
        cookie: ctx.invMgrCookie,
        idempotencyKey: randomUUID(),
        body: {},
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(invMgrApproveFail.status).toBe(403);

    // OWNER approves -> reconciles against live stock and marks RECONCILED
    const ownerApproveRes = await postApproveStockCountRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${sessionId}/approve`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: { notes: "Approved after spot check" },
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(ownerApproveRes.status).toBe(200);
    const approveData = (await ownerApproveRes.json()).data;
    expect(approveData.status).toBe("RECONCILED");
    expect(approveData.summary.gainCount).toBe(1);
    expect(approveData.summary.lossCount).toBe(1);
    // +3 Milk @ ₹30 = +90.00; -1 Maggi @ ₹10 = -10.00 -> net +80.00
    expect(approveData.summary.netAssetCostDelta).toBe("80.00");

    // Fetch count sheet and verify varianceQty stored exact live deltas (-1.000, +3.000)
    const detailRes = await getStockCountByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${sessionId}`, "GET", {
        cookie: ctx.ownerCookie,
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );
    const detail = (await detailRes.json()).data;
    const maggiItem = detail.items.find((i: { productId: string }) => i.productId === ctx.maggi.id);
    const milkItem = detail.items.find((i: { productId: string }) => i.productId === ctx.milk.id);
    expect(maggiItem.varianceQty).toBe("-1.000");
    expect(milkItem.varianceQty).toBe("3.000");

    // Re-approving with new idempotency key returns 409 CONFLICT
    const doubleApprove = await postApproveStockCountRoute(
      makeRequest(`http://localhost:3000/api/v1/inventory/stock-counts/${sessionId}/approve`, "POST", {
        cookie: ctx.ownerCookie,
        idempotencyKey: randomUUID(),
        body: {},
      }),
      { params: Promise.resolve({ id: sessionId }) },
    );
    expect(doubleApprove.status).toBe(409);

    // Every mathematical, batch, and GL invariant must hold
    const integrity = await verifyInventoryIntegrity(prisma, ctx.storeId);
    expect(integrity.ok).toBe(true);
    expect(integrity.checks.stockLedgerMatchesBalance).toBe(true);
    expect(integrity.checks.batchesMatchBatchTrackedBalances).toBe(true);
    expect(integrity.checks.inventoryAssetMatchesGl1300).toBe(true);
    expect(integrity.checks.glTrialBalanceZero).toBe(true);
    expect(integrity.totals.sumInventoryAsset).toBe("590.00"); // 44*10 + 5*30 = 440 + 150
  });
});
