import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import {
  backfillMultiTenantFoundation,
  validateTenantBackfillIntegrity,
} from "@/modules/tenant/backfill.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookieHeader?: string,
  idempotencyKey?: string,
): NextRequest {
  const headers = new Headers({
    origin: "http://localhost:3000",
    host: "localhost:3000",
  });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);

  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function cleanAllTables() {
  await prisma.inventoryReservation.deleteMany({});
  await prisma.onlineOrderPayment.deleteMany({});
  await prisma.onlineOrderEvent.deleteMany({});
  await prisma.onlineOrderItem.deleteMany({});
  await prisma.onlineOrder.deleteMany({});
  await prisma.onlineCartItem.deleteMany({});
  await prisma.onlineCart.deleteMany({});
  await prisma.customerStoreLink.deleteMany({});
  await prisma.customerAddress.deleteMany({});
  await prisma.customerSession.deleteMany({});
  await prisma.otpChallenge.deleteMany({});
  await prisma.customerAccount.deleteMany({});
  await prisma.storeMembership.deleteMany({});
  await prisma.userMembership.deleteMany({});
  await prisma.featureEntitlement.deleteMany({});
  await prisma.subscription.deleteMany({});
  await prisma.tenantSettings.deleteMany({});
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

describe("SAAS-002 existing-shop multi-tenant backfill & integrity validation", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("idempotently migrates single-shop records to Tenant #1 with memberships, slugs, entitlements, and 7/7 integrity", async () => {
    const { POST: postBootstrap } = await import("@/app/api/v1/bootstrap/owner/route");
    const { POST: postOpenReg } = await import("@/app/api/v1/cash-register/open/route");
    const { POST: postCategory } = await import("@/app/api/v1/categories/route");
    const { GET: getUnits } = await import("@/app/api/v1/units/route");
    const { POST: postProduct } = await import("@/app/api/v1/products/route");
    const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
    const { POST: postCustomer } = await import("@/app/api/v1/customers/route");
    const { POST: postSale } = await import("@/app/api/v1/sales/route");

    const bootRes = await postBootstrap(
      makeJsonReq("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Shree Ganesh Kirana",
        storeName: "Shree Ganesh Main",
        ownerName: "Ramesh Agarwal",
        phone: "9822211100",
        username: "ramesh_owner",
        password: "StrongPassword@123",
        gstRegistrationType: "UNREGISTERED",
        defaultLocale: "en",
      }),
    );
    expect(bootRes.status).toBe(201);
    const cookie = `${SESSION_COOKIE_NAME}=${extractSessionCookie(bootRes)}`;

    await postOpenReg(
      makeJsonReq(
        "http://localhost:3000/api/v1/cash-register/open",
        "POST",
        { openingCash: "1000.00" },
        cookie,
        randomUUID(),
      ),
    );

    const catRes = await postCategory(
      makeJsonReq("http://localhost:3000/api/v1/categories", "POST", { name: "Groceries" }, cookie),
    );
    const catId = (await catRes.json()).data.id as string;

    const unitsRes = await getUnits(
      makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, cookie),
    );
    const units = (await unitsRes.json()).data as Array<{ id: string; symbol: string }>;
    const pcsUnit = units.find((u) => u.symbol === "pcs")!;

    const prodRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          name: "Parle-G 100g",
          categoryId: catId,
          sku: "PARLE-SAAS",
          measurementType: "COUNT",
          baseUnitId: pcsUnit.id,
          defaultPurchaseUnitId: pcsUnit.id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: pcsUnit.id,
          saleToBaseFactor: 1,
          mrp: "10.00",
          sellingPrice: "10.00",
          purchasePrice: "8.00",
          gstRate: "0.00",
          taxMode: "INCLUSIVE",
        },
        cookie,
        randomUUID(),
      ),
    );
    const prodId = (await prodRes.json()).data.id as string;

    await postOpening(
      makeJsonReq(
        "http://localhost:3000/api/v1/inventory/opening-stock",
        "POST",
        { productId: prodId, unitId: pcsUnit.id, qty: "20", unitCost: "8.00" },
        cookie,
        randomUUID(),
      ),
    );

    const custRes = await postCustomer(
      makeJsonReq(
        "http://localhost:3000/api/v1/customers",
        "POST",
        { name: "Sunita Patil", phone: "9899900011", creditLimit: "1000.00" },
        cookie,
        randomUUID(),
      ),
    );
    const customerId = (await custRes.json()).data.id as string;

    const saleRes = await postSale(
      makeJsonReq(
        "http://localhost:3000/api/v1/sales",
        "POST",
        {
          action: "COMPLETE",
          customerId,
          items: [{ productId: prodId, unitId: pcsUnit.id, unitQty: 3 }],
          payments: [{ paymentMethod: "CASH", amount: "10.00" }],
          creditAmount: "20.00",
        },
        cookie,
        randomUUID(),
      ),
    );
    expect(saleRes.status).toBe(201);
    const saleJson = await saleRes.json();
    const originalSaleId = saleJson.data.id as string;
    const originalInvoiceNo = saleJson.data.invoiceNumber as string;

    // Simulate pre-SaaS state: clear tenantId/slugs if triggers set anything later
    const summary1 = await backfillMultiTenantFoundation();
    expect(summary1.businessesProcessed).toBe(1);
    expect(summary1.storesProcessed).toBe(1);
    expect(summary1.membershipsEnsured).toBe(1);
    expect(summary1.storeMembershipsEnsured).toBe(1);

    // Run a second time to verify idempotency
    const summary2 = await backfillMultiTenantFoundation();
    expect(summary2.businessesProcessed).toBe(1);
    expect(summary2.updatedTableRows["Sale"]).toBe(0);

    const validation = await validateTenantBackfillIntegrity();
    expect(validation.ok).toBe(true);
    expect(validation.missingBusinessSlugs).toBe(0);
    expect(validation.missingStoreSlugs).toBe(0);
    expect(validation.missingTenantSettings).toBe(0);
    expect(validation.missingSubscriptions).toBe(0);
    expect(validation.missingUserMemberships).toBe(0);
    expect(validation.nullTenantRows).toEqual({});
    expect(validation.mismatchedTenantRows).toEqual({});
    expect(validation.storeReconciliations).toHaveLength(1);
    expect(validation.storeReconciliations[0]?.passedCount).toBe(7);
    expect(validation.storeReconciliations[0]?.ok).toBe(true);

    // Verify historical records & slugs preserved
    const persistedSale = await prisma.sale.findUniqueOrThrow({
      where: { id: originalSaleId },
      include: { items: true, payments: true },
    });
    expect(persistedSale.invoiceNumber).toBe(originalInvoiceNo);
    expect(persistedSale.tenantId).toBeTruthy();
    expect(persistedSale.items[0]?.tenantId).toBe(persistedSale.tenantId);
    expect(persistedSale.payments[0]?.tenantId).toBe(persistedSale.tenantId);
  });
});
