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
let getCategoriesRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let patchCategoryRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let getProductsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let lookupProductsRoute: (req: NextRequest) => Promise<Response>;
let getProductByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let patchProductByIdRoute: (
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

async function cleanAllCatalogAndAuthTables() {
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

describe("Phase 2 live PostgreSQL integration (Categories, Units, Products, Cost Redaction)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ GET: getCategoriesRoute, POST: postCategoriesRoute } = await import(
      "@/app/api/v1/categories/route"
    ));
    ({ PATCH: patchCategoryRoute } = await import("@/app/api/v1/categories/[id]/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ GET: getProductsRoute, POST: postProductsRoute } = await import(
      "@/app/api/v1/products/route"
    ));
    ({ GET: lookupProductsRoute } = await import("@/app/api/v1/products/lookup/route"));
    ({ GET: getProductByIdRoute, PATCH: patchProductByIdRoute } = await import(
      "@/app/api/v1/products/[id]/route"
    ));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllCatalogAndAuthTables();
  });

  afterAll(async () => {
    await cleanAllCatalogAndAuthTables();
    await prisma.$disconnect();
  });

  async function seedOwnerAndCashier() {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Ganesh Traders",
          storeName: "Ganesh Kirana",
          ownerName: "Ramesh",
          username: "owner",
          password: "OwnerPassword1",
        },
      }),
    );
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Amit Cashier",
        username: "cashier",
        passwordHash: await hashPassword("CashierPass1"),
        role: "CASHIER",
        isActive: true,
      },
    });
    const cashierLogin = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: {
          username: "cashier",
          password: "CashierPass1",
        },
      }),
    );
    const cashierCookie = extractSessionCookie(cashierLogin);

    return { ownerCookie, cashierCookie, storeId: store.id };
  }

  it("manages category hierarchy, prevents duplicates and cycles, and enforces RBAC", async () => {
    const { ownerCookie, cashierCookie } = await seedOwnerAndCashier();

    // Cashier blocked from creating category
    const cashierCreate = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: cashierCookie,
        body: { name: "Snacks" },
      }),
    );
    expect(cashierCreate.status).toBe(403);

    // Owner creates root category
    const rootRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Grains & Pulses" },
      }),
    );
    expect(rootRes.status).toBe(201);
    const rootJson = (await rootRes.json()) as { data: { id: string } };
    const rootId = rootJson.data.id;

    // Duplicate root category name rejected (partial unique index)
    const dupRootRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Grains & Pulses" },
      }),
    );
    expect(dupRootRes.status).toBe(409);

    // Create child subcategory
    const subRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Dals", parentId: rootId },
      }),
    );
    expect(subRes.status).toBe(201);
    const subJson = (await subRes.json()) as { data: { id: string } };
    const subId = subJson.data.id;

    // Prevent circular parent hierarchy (root -> sub)
    const cycleRes = await patchCategoryRoute(
      makeRequest(`http://localhost:3000/api/v1/categories/${rootId}`, "PATCH", {
        cookie: ownerCookie,
        body: { parentId: subId },
      }),
      { params: Promise.resolve({ id: rootId }) },
    );
    expect(cycleRes.status).toBe(400);

    // Deactivate subcategory and verify ?includeInactive=false hides it
    const deactivateRes = await patchCategoryRoute(
      makeRequest(`http://localhost:3000/api/v1/categories/${subId}`, "PATCH", {
        cookie: ownerCookie,
        body: { isActive: false },
      }),
      { params: Promise.resolve({ id: subId }) },
    );
    expect(deactivateRes.status).toBe(200);

    const activeListRes = await getCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "GET", { cookie: cashierCookie }),
    );
    const activeJson = (await activeListRes.json()) as { data: Array<{ id: string }> };
    const activeIds = activeJson.data.map((c) => c.id);
    expect(activeIds).toContain(rootId);
    expect(activeIds).not.toContain(subId);

    const allListRes = await getCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories?includeInactive=true", "GET", {
        cookie: cashierCookie,
      }),
    );
    const allJson = (await allListRes.json()) as { data: Array<{ id: string }> };
    const allIds = allJson.data.map((c) => c.id);
    expect(allIds).toContain(rootId);
    expect(allIds).toContain(subId);
    expect(allJson.data.length).toBe(activeJson.data.length + 1);
  });

  it("creates multi-unit products idempotently, redacts cost from cashiers, supports POS lookup, and audits edits", async () => {
    const { ownerCookie, cashierCookie } = await seedOwnerAndCashier();

    const unitsRes = await getUnitsRoute(
      makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
    );
    const unitsJson = (await unitsRes.json()) as {
      data: Array<{ id: string; code: string }>;
    };
    const gUnit = unitsJson.data.find((u) => u.code === "g")!;
    const kgUnit = unitsJson.data.find((u) => u.code === "kg")!;
    const pktUnit = unitsJson.data.find((u) => u.code === "pkt")!;

    const catRes = await postCategoriesRoute(
      makeRequest("http://localhost:3000/api/v1/categories", "POST", {
        cookie: ownerCookie,
        body: { name: "Staples" },
      }),
    );
    const catId = ((await catRes.json()) as { data: { id: string } }).data.id;

    const idemKey = randomUUID();
    const productPayload = {
      name: "Toor Dal (Loose)",
      brand: "Farm Fresh",
      searchAliases: "arhar dal, tur dal, tandul",
      categoryId: catId,
      sku: "DAL-TOOR-01",
      barcode: "890111100001",
      hsnCode: "0713",
      baseUnitId: gUnit.id,
      defaultPurchaseUnitId: kgUnit.id,
      purchaseToBaseFactor: 1000,
      defaultSaleUnitId: kgUnit.id,
      saleToBaseFactor: 1000,
      purchasePrice: 128,
      mrp: 160,
      sellingPrice: 148,
      taxMode: "INCLUSIVE",
      gstRate: 0,
      minStockLevel: 5000,
      trackBatches: false,
      trackExpiry: false,
      alternateUnits: [
        {
          unitId: pktUnit.id,
          factorToBase: 500,
          unitBarcode: "890111100500",
          unitSellingPrice: 75,
        },
      ],
    };

    const createRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: idemKey,
        body: productPayload,
      }),
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      data: { id: string; purchasePrice?: string; units: Array<{ unitId: string }> };
    };
    const productId = createdJson.data.id;
    expect(createdJson.data.purchasePrice).toBe("128.00");
    expect(createdJson.data.units).toHaveLength(3);

    // Idempotent replay
    const replayRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: idemKey,
        body: productPayload,
      }),
    );
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers.get("x-idempotent-replay")).toBe("true");

    // Duplicate SKU rejected
    const dupSkuRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { ...productPayload, barcode: "890111199999", alternateUnits: [] },
      }),
    );
    expect(dupSkuRes.status).toBe(409);

    // Cashier reads products -> purchasePrice strictly omitted!
    const cashierListRes = await getProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products?search=arhar", "GET", {
        cookie: cashierCookie,
      }),
    );
    expect(cashierListRes.status).toBe(200);
    const cashierListJson = (await cashierListRes.json()) as {
      data: Array<{ id: string; purchasePrice?: string; sellingPrice: string }>;
    };
    expect(cashierListJson.data).toHaveLength(1);
    expect(cashierListJson.data[0]?.sellingPrice).toBe("148.00");
    expect("purchasePrice" in (cashierListJson.data[0] ?? {})).toBe(false);

    // POS unit-barcode lookup returns matchedUnitId = pktUnit.id and redacts purchasePrice for cashier
    const lookupRes = await lookupProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products/lookup?q=890111100500", "GET", {
        cookie: cashierCookie,
      }),
    );
    expect(lookupRes.status).toBe(200);
    const lookupJson = (await lookupRes.json()) as {
      data: {
        exactMatch: boolean;
        items: Array<{ matchedUnitId?: string; purchasePrice?: string }>;
      };
    };
    expect(lookupJson.data.exactMatch).toBe(true);
    expect(lookupJson.data.items[0]?.matchedUnitId).toBe(pktUnit.id);
    expect("purchasePrice" in (lookupJson.data.items[0] ?? {})).toBe(false);

    // Cashier cannot view product cost on detail endpoint either
    const cashierDetailRes = await getProductByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/products/${productId}`, "GET", {
        cookie: cashierCookie,
      }),
      { params: Promise.resolve({ id: productId }) },
    );
    expect(cashierDetailRes.status).toBe(200);
    const cashierDetailJson = (await cashierDetailRes.json()) as {
      data: { purchasePrice?: string };
    };
    expect("purchasePrice" in cashierDetailJson.data).toBe(false);

    // Owner updates price, GST, and conversion -> AuditLog captures PRICE_CHANGED, TAX_CHANGED, UNIT_CHANGED
    const patchRes = await patchProductByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/products/${productId}`, "PATCH", {
        cookie: ownerCookie,
        body: {
          ...productPayload,
          sellingPrice: 152,
          gstRate: 5,
          alternateUnits: [
            {
              unitId: pktUnit.id,
              factorToBase: 250,
              unitBarcode: "890111100250",
              unitSellingPrice: 40,
            },
          ],
        },
      }),
      { params: Promise.resolve({ id: productId }) },
    );
    expect(patchRes.status).toBe(200);

    const audits = await prisma.auditLog.findMany({
      where: { entityType: "Product", entityId: productId },
      orderBy: { createdAt: "asc" },
    });
    const actions = audits.map((a) => a.action).sort();
    expect(actions).toEqual(["PRICE_CHANGED", "TAX_CHANGED", "UNIT_CHANGED"]);
  });
});
