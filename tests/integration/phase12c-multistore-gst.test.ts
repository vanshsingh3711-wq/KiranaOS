import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { verifyIntegrity } from "@/modules/accounting/reconciliation.service";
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
let patchStoreRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postSuppliersRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postPurchasesRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSalesReturnRoute: (req: NextRequest) => Promise<Response>;
let getStoresRoute: (req: NextRequest) => Promise<Response>;
let postStoresRoute: (req: NextRequest) => Promise<Response>;
let postSwitchStoreRoute: (req: NextRequest) => Promise<Response>;
let postStoreTransferRoute: (req: NextRequest) => Promise<Response>;
let getBalancesRoute: (req: NextRequest) => Promise<Response>;
let getGstSummaryRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 12C Integration Tests — Multi-Store Hub, Transfers & GSTR-1/3B Exports", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ PATCH: patchStoreRoute } = await import("@/app/api/v1/store/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postSuppliersRoute } = await import("@/app/api/v1/suppliers/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postPurchasesRoute } = await import("@/app/api/v1/purchases/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSalesReturnRoute } = await import("@/app/api/v1/sales-returns/route"));
    ({ GET: getStoresRoute, POST: postStoresRoute } = await import("@/app/api/v1/stores/route"));
    ({ POST: postSwitchStoreRoute } = await import("@/app/api/v1/stores/switch/route"));
    ({ POST: postStoreTransferRoute } = await import("@/app/api/v1/stores/transfers/route"));
    ({ GET: getBalancesRoute } = await import("@/app/api/v1/inventory/balances/route"));
    ({ GET: getGstSummaryRoute } = await import("@/app/api/v1/reports/gst-summary/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("manages multi-store branches, executes WAC-balanced inter-store transfers with 7/7 integrity on both stores, switches sessions safely & exports GSTR-1/3B", async () => {
    // 1. Bootstrap Store 1 + set REGULAR GST dealer
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Desai Kirana Group",
          storeName: "Desai Main Pune",
          ownerName: "Meera Owner",
          username: "owner12c",
          password: "Password@123",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store1 = await prisma.store.findFirstOrThrow();

    const patchStoreRes = await patchStoreRoute(
      makeRequest("http://localhost:3000/api/v1/store", "PATCH", {
        cookie: ownerCookie,
        body: {
          name: store1.name,
          gstRegistrationType: "REGULAR",
          gstin: "27ABCDE1234F1Z5",
          defaultLocale: "en",
          allowNegativeStock: false,
          expiryAlertDays: 30,
          defaultMinStock: 5,
        },
      }),
    );
    expect(patchStoreRes.status).toBe(200);

    // Create MANAGER to verify non-Owner cannot provision or switch branches
    await prisma.user.create({
      data: {
        storeId: store1.id,
        fullName: "Manager 12C",
        username: "mgr12c",
        passwordHash: await hashPassword("Password@123"),
        role: "MANAGER",
        isActive: true,
      },
    });
    const mgrCookie = extractSessionCookie(
      await postLoginRoute(
        makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
          body: { username: "mgr12c", password: "Password@123" },
        }),
      ),
    );

    // 2. Seed catalog, purchase (w/ 5% GST ITC), B2C sale, B2B GST sale & partial sales return in Store 1
    const unitsJson = await (
      await getUnitsRoute(makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }))
    ).json();
    const kgId = (unitsJson.data as Array<{ id: string; code: string }>).find((u) => u.code === "kg")!.id;

    const catId = (
      await (
        await postCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/categories", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Staples" },
          }),
        )
      ).json()
    ).data.id as string;

    const supId = (
      await (
        await postSuppliersRoute(
          makeRequest("http://localhost:3000/api/v1/suppliers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Pune Dal Mill", gstin: "27XYZDE1234F1Z9" },
          }),
        )
      ).json()
    ).data.id as string;

    const prodRes = await postProductsRoute(
      makeRequest("http://localhost:3000/api/v1/products", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          name: "Toor Dal Premium",
          categoryId: catId,
          sku: "TDAL-0713",
          hsnCode: "0713",
          baseUnitId: kgId,
          defaultPurchaseUnitId: kgId,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: kgId,
          saleToBaseFactor: 1,
          purchasePrice: "100.00",
          mrp: "160.00",
          sellingPrice: "150.00",
          gstRate: "5.00",
          taxMode: "EXCLUSIVE",
        },
      }),
    );
    const prodId = (await prodRes.json()).data.id as string;

    await postPurchasesRoute(
      makeRequest("http://localhost:3000/api/v1/purchases", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          supplierId: supId,
          items: [{ productId: prodId, unitId: kgId, unitQty: "20", unitPrice: "100.00", gstRate: "5.00" }],
          initialPayment: { paymentMethod: "CASH", amount: "2100.00" },
        },
      }),
    );

    const b2bCustId = (
      await (
        await postCustomersRoute(
          makeRequest("http://localhost:3000/api/v1/customers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Hotel Sahyadri LLP", gstin: "27AABCU9603R1ZM" },
          }),
        )
      ).json()
    ).data.id as string;

    // Walk-in B2C sale: 5 kg @ 150 excl -> 750 + 37.50 tax = 787.50, then return 1 kg -> net 4 kg (600 + 30 tax)
    const b2cSaleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          items: [{ productId: prodId, unitId: kgId, unitQty: "5" }],
          payments: [{ paymentMethod: "CASH", amount: "787.50" }],
        },
      }),
    );
    const b2cSale = (await b2cSaleRes.json()).data;

    await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: b2cSale.id,
          refundMode: "CASH",
          reason: "1 kg excess",
          items: [{ saleItemId: b2cSale.items[0].id, qty: "1" }],
        },
      }),
    );

    // B2B GST Sale: 2 kg -> 300 + 15 tax = 315.00
    await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: b2bCustId,
          items: [{ productId: prodId, unitId: kgId, unitQty: "2" }],
          payments: [{ paymentMethod: "UPI", amount: "315.00" }],
        },
      }),
    );

    // 3. Create Branch Store 2 (Manager forbidden 403, Owner 201)
    const mgrBranchDenied = await postStoresRoute(
      makeRequest("http://localhost:3000/api/v1/stores", "POST", {
        cookie: mgrCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Unauthorized Branch" },
      }),
    );
    expect(mgrBranchDenied.status).toBe(403);

    const branch2Res = await postStoresRoute(
      makeRequest("http://localhost:3000/api/v1/stores", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { name: "Desai Kothrud Branch", code: "KTH02", gstRegistrationType: "REGULAR" },
      }),
    );
    expect(branch2Res.status).toBe(201);
    const store2 = (await branch2Res.json()).data as { id: string; name: string };

    // 4. Inter-Store Transfer: 4 kg from Store 1 -> Store 2 (WAC = 100/kg -> ₹400.00)
    const trRes = await postStoreTransferRoute(
      makeRequest("http://localhost:3000/api/v1/stores/transfers", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          sourceStoreId: store1.id,
          destinationStoreId: store2.id,
          items: [{ sourceProductId: prodId, qtyBase: "4" }],
        },
      }),
    );
    expect(trRes.status).toBe(201);
    const trData = (await trRes.json()).data;
    expect(trData.transferNumber).toMatch(/^TRN-/);
    expect(trData.totalCostValue).toBe("400.00");

    // Verify 7/7 GL & Stock Reconciliation on BOTH stores!
    const integrity1 = await verifyIntegrity(store1.id);
    const integrity2 = await verifyIntegrity(store2.id);
    expect(integrity1.ok).toBe(true);
    expect(integrity1.passedCount).toBe(7);
    expect(integrity2.ok).toBe(true);
    expect(integrity2.passedCount).toBe(7);

    // 5. Consolidated Hub & Session Store Switch
    const hubRes = await getStoresRoute(
      makeRequest("http://localhost:3000/api/v1/stores", "GET", { cookie: ownerCookie }),
    );
    expect(hubRes.status).toBe(200);
    const hub = (await hubRes.json()).data;
    expect(hub.totals.branchCount).toBe(2);
    // 14 kg total remaining across Store 1 (10kg) + Store 2 (4kg) = ₹1400.00 WAC!
    expect(hub.totals.inventoryAssetValue).toBe("1400.00");

    // Cross-business switch protection: unrelated business store cannot be switched into
    const otherBiz = await prisma.business.create({ data: { name: "Rival Co" } });
    const rivalStore = await prisma.store.create({
      data: { businessId: otherBiz.id, name: "Rival Shop", code: "RIV01" },
    });
    const crossBizSwitch = await postSwitchStoreRoute(
      makeRequest("http://localhost:3000/api/v1/stores/switch", "POST", {
        cookie: ownerCookie,
        body: { targetStoreId: rivalStore.id },
      }),
    );
    expect(crossBizSwitch.status).toBe(404);

    // Switch Owner session to Store 2 -> balances should show 4.000 kg transferred
    const switchOk = await postSwitchStoreRoute(
      makeRequest("http://localhost:3000/api/v1/stores/switch", "POST", {
        cookie: ownerCookie,
        body: { targetStoreId: store2.id },
      }),
    );
    expect(switchOk.status).toBe(200);

    const store2Balances = (
      await (
        await getBalancesRoute(
          makeRequest("http://localhost:3000/api/v1/inventory/balances", "GET", { cookie: ownerCookie }),
        )
      ).json()
    ).data;
    expect(store2Balances.items).toHaveLength(1);
    expect(store2Balances.items[0].sku).toBe("TDAL-0713");
    expect(store2Balances.items[0].onHandQty).toBe("4.000");

    // Switch back to Store 1 to check Store 1 GST Returns
    await postSwitchStoreRoute(
      makeRequest("http://localhost:3000/api/v1/stores/switch", "POST", {
        cookie: ownerCookie,
        body: { targetStoreId: store1.id },
      }),
    );

    // 6. Statutory GSTR-1 & GSTR-3B JSON/CSV verification
    const gstRes = await getGstSummaryRoute(
      makeRequest("http://localhost:3000/api/v1/reports/gst-summary?preset=this_month", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(gstRes.status).toBe(200);
    const gst = (await gstRes.json()).data;
    expect(gst.gstr1.b2bCount).toBe(1);
    expect(gst.gstr1.b2b[0].customerGstin).toBe("27AABCU9603R1ZM");
    expect(gst.gstr1.hsn[0].hsnCode).toBe("0713");
    // Net outward tax: B2C net (30.00) + B2B (15.00) = 45.00; Inward ITC = 100.00 -> net cash payable = 0.00
    expect(gst.gstr3b.outwardTotalTax).toBe("45.00");
    expect(gst.gstr3b.eligibleItcTotal).toBe("100.00");
    expect(gst.gstr3b.estimatedNetCashGstPayable).toBe("0.00");

    const gstr1JsonRes = await getGstSummaryRoute(
      makeRequest("http://localhost:3000/api/v1/reports/gst-summary?download=gstr1-json", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(gstr1JsonRes.status).toBe(200);
    const portalJson = JSON.parse(await gstr1JsonRes.text());
    expect(portalJson.gstin).toBe("27ABCDE1234F1Z5");
    expect(portalJson.b2b).toHaveLength(1);
    expect(portalJson.hsn.data[0].hsn_sc).toBe("0713");
  });
});
