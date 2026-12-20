import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedStoreDefaults } from "@/modules/accounting/coa-seed";
import {
  ensureUserStoreMembership,
  provisionTenantDefaults,
  requireEntitlement,
} from "@/modules/auth/entitlements";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME, getAuthContextFromToken } from "@/modules/auth/session";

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
  cookieToken?: string,
  idempotencyKey?: string,
): NextRequest {
  const headers = new Headers({
    origin: "http://localhost:3000",
    host: "localhost:3000",
  });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookieToken) headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieToken}`);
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
  await prisma.featureEntitlement.deleteMany({});
  await prisma.subscription.deleteMany({});
  await prisma.tenantSettings.deleteMany({});
  await prisma.storeMembership.deleteMany({});
  await prisma.userMembership.deleteMany({});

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

interface TenantWorkspaceSeed {
  tenantId: string;
  tenantSlug: string;
  storeId: string;
  storeCode: string;
  token: string;
  staffUserId: string;
  categoryId: string;
  productId: string;
  customerId: string;
  supplierId: string;
  saleId: string;
  expenseId: string;
}

async function seedTenantWithOperations(opts: {
  businessName: string;
  businessSlug: string;
  storeName: string;
  storeCode: string;
  password: string;
}): Promise<TenantWorkspaceSeed> {
  const { POST: postLogin } = await import("@/app/api/v1/auth/login/route");
  const { POST: postCategory } = await import("@/app/api/v1/categories/route");
  const { GET: getUnits } = await import("@/app/api/v1/units/route");
  const { POST: postProduct } = await import("@/app/api/v1/products/route");
  const { POST: postOpening } = await import("@/app/api/v1/inventory/opening-stock/route");
  const { POST: postCustomer } = await import("@/app/api/v1/customers/route");
  const { POST: postSupplier } = await import("@/app/api/v1/suppliers/route");
  const { POST: postOpenReg } = await import("@/app/api/v1/cash-register/open/route");
  const { POST: postSale } = await import("@/app/api/v1/sales/route");
  const { GET: getExpCats } = await import("@/app/api/v1/expense-categories/route");
  const { POST: postExpense } = await import("@/app/api/v1/expenses/route");
  const { POST: postStaff } = await import("@/app/api/v1/staff/route");

  const ownerHash = await hashPassword(opts.password);

  const created = await prisma.$transaction(async (tx) => {
    const biz = await tx.business.create({
      data: {
        name: opts.businessName,
        slug: opts.businessSlug,
        status: "ACTIVE",
        planCode: "CORE",
      },
    });
    const store = await tx.store.create({
      data: {
        businessId: biz.id,
        name: opts.storeName,
        code: opts.storeCode,
        slug: `${opts.businessSlug}-main`,
        isActive: true,
      },
    });
    await provisionTenantDefaults(tx, {
      tenantId: biz.id,
      planCode: "CORE",
      maxStoresLimit: 1,
    });
    await seedStoreDefaults(tx, store.id);

    const owner = await tx.user.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        fullName: `${opts.businessName} Owner`,
        username: "owner",
        passwordHash: ownerHash,
        role: "OWNER",
        isActive: true,
      },
    });
    await ensureUserStoreMembership(tx, {
      tenantId: biz.id,
      userId: owner.id,
      storeId: store.id,
      role: "OWNER",
      isActive: true,
    });

    return { biz, store, owner };
  });

  const loginRes = await postLogin(
    makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
      storeCode: opts.storeCode,
      username: "owner",
      password: opts.password,
    }),
  );
  expect(loginRes.status).toBe(200);
  const token = extractSessionCookie(loginRes);

  const staffRes = await postStaff(
    makeJsonReq(
      "http://localhost:3000/api/v1/staff",
      "POST",
      {
        fullName: `Cashier ${opts.storeCode}`,
        username: `cashier_${opts.storeCode.toLowerCase()}`,
        password: "StaffPassword@1",
        role: "CASHIER",
        preferredLocale: "en",
        maxDiscountPct: "5",
      },
      token,
    ),
  );
  expect(staffRes.status).toBe(201);
  const staffUserId = (await staffRes.json()).data.id as string;

  await postOpenReg(
    makeJsonReq(
      "http://localhost:3000/api/v1/cash-register/open",
      "POST",
      { openingCash: "1000.00" },
      token,
      randomUUID(),
    ),
  );

  const catRes = await postCategory(
    makeJsonReq(
      "http://localhost:3000/api/v1/categories",
      "POST",
      { name: `Grocery ${opts.storeCode}` },
      token,
    ),
  );
  expect(catRes.status).toBe(201);
  const categoryId = (await catRes.json()).data.id as string;

  const unitsRes = await getUnits(
    makeJsonReq("http://localhost:3000/api/v1/units", "GET", undefined, token),
  );
  const units = (await unitsRes.json()).data as Array<{ id: string; code: string }>;
  const pcsUnit = units.find((u) => u.code === "pcs")!;

  const prodRes = await postProduct(
    makeJsonReq(
      "http://localhost:3000/api/v1/products",
      "POST",
      {
        name: `Biscuit ${opts.storeCode}`,
        categoryId,
        sku: `BISC-${opts.storeCode}`,
        baseUnitId: pcsUnit.id,
        defaultPurchaseUnitId: pcsUnit.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcsUnit.id,
        saleToBaseFactor: 1,
        purchasePrice: "8.00",
        mrp: "10.00",
        sellingPrice: "10.00",
        gstRate: "0",
        taxMode: "INCLUSIVE",
      },
      token,
      randomUUID(),
    ),
  );
  expect(prodRes.status).toBe(201);
  const productId = (await prodRes.json()).data.id as string;

  await postOpening(
    makeJsonReq(
      "http://localhost:3000/api/v1/inventory/opening-stock",
      "POST",
      {
        productId,
        unitId: pcsUnit.id,
        qty: "25",
        unitCost: "8.00",
      },
      token,
      randomUUID(),
    ),
  );

  const custRes = await postCustomer(
    makeJsonReq(
      "http://localhost:3000/api/v1/customers",
      "POST",
      {
        name: `Customer ${opts.storeCode}`,
        phone: opts.storeCode.includes("A") ? "9811111111" : "9822222222",
      },
      token,
      randomUUID(),
    ),
  );
  expect(custRes.status).toBe(201);
  const customerId = (await custRes.json()).data.id as string;

  const supRes = await postSupplier(
    makeJsonReq(
      "http://localhost:3000/api/v1/suppliers",
      "POST",
      {
        name: `Supplier ${opts.storeCode}`,
        phone: opts.storeCode.includes("A") ? "9711111111" : "9722222222",
      },
      token,
      randomUUID(),
    ),
  );
  expect(supRes.status).toBe(201);
  const supplierId = (await supRes.json()).data.id as string;

  const saleRes = await postSale(
    makeJsonReq(
      "http://localhost:3000/api/v1/sales",
      "POST",
      {
        action: "COMPLETE",
        customerId,
        items: [{ productId, unitId: pcsUnit.id, unitQty: "2" }],
        payments: [{ paymentMethod: "CASH", amount: "20.00" }],
      },
      token,
      randomUUID(),
    ),
  );
  expect(saleRes.status).toBe(201);
  const saleId = (await saleRes.json()).data.id as string;

  const expCatsRes = await getExpCats(
    makeJsonReq("http://localhost:3000/api/v1/expense-categories", "GET", undefined, token),
  );
  const expCats = (await expCatsRes.json()).data as Array<{ id: string }>;
  const expRes = await postExpense(
    makeJsonReq(
      "http://localhost:3000/api/v1/expenses",
      "POST",
      {
        categoryId: expCats[0]!.id,
        amount: "50.00",
        paymentMethod: "CASH",
        notes: `Shop ${opts.storeCode} expense`,
      },
      token,
      randomUUID(),
    ),
  );
  expect(expRes.status).toBe(201);
  const expenseId = (await expRes.json()).data.id as string;

  return {
    tenantId: created.biz.id,
    tenantSlug: created.biz.slug,
    storeId: created.store.id,
    storeCode: created.store.code,
    token,
    staffUserId,
    categoryId,
    productId,
    customerId,
    supplierId,
    saleId,
    expenseId,
  };
}

describe("SaaS Phase 2 — Tenant Auth Disambiguation & Cross-Tenant Isolation (SAAS-004, SAAS-005)", () => {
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

  it("disambiguates identical usernames via storeCode/tenantSlug and isolates suspended tenants and revoked memberships", async () => {
    const { POST: postLogin } = await import("@/app/api/v1/auth/login/route");
    const { GET: getMe } = await import("@/app/api/v1/auth/me/route");
    const { GET: getProducts } = await import("@/app/api/v1/products/route");

    const shopA = await seedTenantWithOperations({
      businessName: "Shop Alpha Traders",
      businessSlug: "shop-alpha",
      storeName: "Shop Alpha",
      storeCode: "SHOP-A-01",
      password: "ShopAPass@123",
    });

    const shopB = await seedTenantWithOperations({
      businessName: "Shop Beta Mart",
      businessSlug: "shop-beta",
      storeName: "Shop Beta",
      storeCode: "SHOP-B-01",
      password: "ShopBPass@123",
    });

    // 1. Bare username 'owner' collides across tenants and prompts for storeCode without leaking session
    const ambiguousRes = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        username: "owner",
        password: "ShopAPass@123",
      }),
    );
    expect(ambiguousRes.status).toBe(400);
    const ambiguousJson = await ambiguousRes.json();
    expect(ambiguousJson.error.details.requiresStoreCode).toBe(true);
    expect(extractSessionCookie(ambiguousRes)).toBe("");

    // 2. Shop A password cannot authenticate into Shop B
    const wrongTenantPassRes = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopB.storeCode,
        username: "owner",
        password: "ShopAPass@123",
      }),
    );
    expect(wrongTenantPassRes.status).toBe(401);

    // 3. Logging in with Shop A tenantSlug succeeds into Shop A
    const slugLoginRes = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        tenantSlug: shopA.tenantSlug,
        username: "owner",
        password: "ShopAPass@123",
      }),
    );
    expect(slugLoginRes.status).toBe(200);
    const slugJson = await slugLoginRes.json();
    expect(slugJson.data.tenant.id).toBe(shopA.tenantId);
    expect(slugJson.data.store.id).toBe(shopA.storeId);

    // 4. Rate limiting on Shop B does not lock out Shop A
    for (let i = 0; i < 5; i += 1) {
      await postLogin(
        makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
          storeCode: shopB.storeCode,
          username: "owner",
          password: "BadPassword",
        }),
      );
    }
    const shopBBlocked = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopB.storeCode,
        username: "owner",
        password: "ShopBPass@123",
      }),
    );
    expect(shopBBlocked.status).toBe(429);

    const shopAStillWorks = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopA.storeCode,
        username: "owner",
        password: "ShopAPass@123",
      }),
    );
    expect(shopAStillWorks.status).toBe(200);

    resetAllLoginRateLimits();

    // 5. Suspended tenant rejected on both fresh login (403) and active sessions (401)
    await prisma.business.update({
      where: { id: shopB.tenantId },
      data: { status: "SUSPENDED" },
    });

    const suspendedLogin = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopB.storeCode,
        username: "owner",
        password: "ShopBPass@123",
      }),
    );
    expect(suspendedLogin.status).toBe(403);

    const suspendedSessionCheck = await getMe(
      makeJsonReq("http://localhost:3000/api/v1/auth/me", "GET", undefined, shopB.token),
    );
    expect(suspendedSessionCheck.status).toBe(401);

    const suspendedApiCall = await getProducts(
      makeJsonReq("http://localhost:3000/api/v1/products", "GET", undefined, shopB.token),
    );
    expect(suspendedApiCall.status).toBe(401);

    // 6. Reactivate Shop B and test UserMembership revocation
    await prisma.business.update({
      where: { id: shopB.tenantId },
      data: { status: "ACTIVE" },
    });
    const staffLoginRes = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopB.storeCode,
        username: `cashier_${shopB.storeCode.toLowerCase()}`,
        password: "StaffPassword@1",
      }),
    );
    expect(staffLoginRes.status).toBe(200);
    const staffToken = extractSessionCookie(staffLoginRes);

    await prisma.userMembership.updateMany({
      where: { tenantId: shopB.tenantId, userId: shopB.staffUserId },
      data: { isActive: false },
    });

    const revokedSessionCheck = await getMe(
      makeJsonReq("http://localhost:3000/api/v1/auth/me", "GET", undefined, staffToken),
    );
    expect(revokedSessionCheck.status).toBe(401);

    const revokedStaffLogin = await postLogin(
      makeJsonReq("http://localhost:3000/api/v1/auth/login", "POST", {
        storeCode: shopB.storeCode,
        username: `cashier_${shopB.storeCode.toLowerCase()}`,
        password: "StaffPassword@1",
      }),
    );
    expect(revokedStaffLogin.status).toBe(403);
  });

  it("blocks every cross-tenant IDOR, branch switch, transfer, spoofed body, and entitlement bypass", async () => {
    const { GET: getProducts, POST: postProduct } = await import("@/app/api/v1/products/route");
    const { GET: getProductById, PATCH: patchProductById } = await import(
      "@/app/api/v1/products/[id]/route"
    );
    const { PATCH: patchCategoryById } = await import("@/app/api/v1/categories/[id]/route");
    const { GET: getCustomerById } = await import("@/app/api/v1/customers/[id]/route");
    const { POST: postCustomerPayment } = await import(
      "@/app/api/v1/customers/[id]/payments/route"
    );
    const { POST: postCustomer } = await import("@/app/api/v1/customers/route");
    const { GET: getSupplierById } = await import("@/app/api/v1/suppliers/[id]/route");
    const { GET: getSaleById } = await import("@/app/api/v1/sales/[id]/route");
    const { GET: getSalePdf } = await import("@/app/api/v1/sales/[id]/pdf/route");
    const { POST: postVoidSale } = await import("@/app/api/v1/sales/[id]/void/route");
    const { POST: postVoidExpense } = await import("@/app/api/v1/expenses/[id]/void/route");
    const { GET: getStaff, PATCH: patchStaffById } = await import("@/app/api/v1/staff/route").then(
      async (m) => ({
        GET: m.GET,
        PATCH: (await import("@/app/api/v1/staff/[id]/route")).PATCH,
      }),
    );
    const { GET: exportReport } = await import("@/app/api/v1/reports/[reportType]/export/route");
    const { POST: postBranch } = await import("@/app/api/v1/stores/route");
    const { POST: postSwitchStore } = await import("@/app/api/v1/stores/switch/route");
    const { POST: postTransfer } = await import("@/app/api/v1/stores/transfers/route");

    const shopA = await seedTenantWithOperations({
      businessName: "Shop Alpha Traders",
      businessSlug: "shop-alpha",
      storeName: "Shop Alpha",
      storeCode: "SHOP-A-01",
      password: "ShopAPass@123",
    });

    const shopB = await seedTenantWithOperations({
      businessName: "Shop Beta Mart",
      businessSlug: "shop-beta",
      storeName: "Shop Beta",
      storeCode: "SHOP-B-01",
      password: "ShopBPass@123",
    });

    // Cross-tenant IDOR attacks (Shop A cookie targeting Shop B resource IDs)
    expect(
      (
        await getProductById(
          makeJsonReq(
            `http://localhost:3000/api/v1/products/${shopB.productId}`,
            "GET",
            undefined,
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.productId }) },
        )
      ).status,
    ).toBe(404);

    const pcsUnitA = await prisma.unitOfMeasure.findFirstOrThrow({
      where: { storeId: shopA.storeId, code: "pcs" },
    });

    expect(
      (
        await patchProductById(
          makeJsonReq(
            `http://localhost:3000/api/v1/products/${shopB.productId}`,
            "PATCH",
            {
              name: "Hijacked Product",
              categoryId: shopA.categoryId,
              sku: "HIJACK-1",
              baseUnitId: pcsUnitA.id,
              defaultPurchaseUnitId: pcsUnitA.id,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pcsUnitA.id,
              saleToBaseFactor: 1,
              purchasePrice: "1.00",
              mrp: "1.00",
              sellingPrice: "1.00",
            },
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.productId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await patchCategoryById(
          makeJsonReq(
            `http://localhost:3000/api/v1/categories/${shopB.categoryId}`,
            "PATCH",
            { name: "Hijacked Category" },
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.categoryId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getCustomerById(
          makeJsonReq(
            `http://localhost:3000/api/v1/customers/${shopB.customerId}`,
            "GET",
            undefined,
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.customerId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await postCustomerPayment(
          makeJsonReq(
            `http://localhost:3000/api/v1/customers/${shopB.customerId}/payments`,
            "POST",
            { amount: "10.00", paymentMethod: "CASH" },
            shopA.token,
            randomUUID(),
          ),
          { params: Promise.resolve({ id: shopB.customerId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getSupplierById(
          makeJsonReq(
            `http://localhost:3000/api/v1/suppliers/${shopB.supplierId}`,
            "GET",
            undefined,
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.supplierId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getSaleById(
          makeJsonReq(
            `http://localhost:3000/api/v1/sales/${shopB.saleId}`,
            "GET",
            undefined,
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.saleId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getSalePdf(
          makeJsonReq(
            `http://localhost:3000/api/v1/sales/${shopB.saleId}/pdf`,
            "GET",
            undefined,
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.saleId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await postVoidSale(
          makeJsonReq(
            `http://localhost:3000/api/v1/sales/${shopB.saleId}/void`,
            "POST",
            { reason: "Cross tenant void attempt" },
            shopA.token,
            randomUUID(),
          ),
          { params: Promise.resolve({ id: shopB.saleId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await postVoidExpense(
          makeJsonReq(
            `http://localhost:3000/api/v1/expenses/${shopB.expenseId}/void`,
            "POST",
            { reason: "Cross tenant void attempt" },
            shopA.token,
            randomUUID(),
          ),
          { params: Promise.resolve({ id: shopB.expenseId }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await patchStaffById(
          makeJsonReq(
            `http://localhost:3000/api/v1/staff/${shopB.staffUserId}`,
            "PATCH",
            { isActive: false },
            shopA.token,
          ),
          { params: Promise.resolve({ id: shopB.staffUserId }) },
        )
      ).status,
    ).toBe(404);

    // Listing endpoints & CSV exports only contain Shop A records
    const productsListA = await (
      await getProducts(
        makeJsonReq("http://localhost:3000/api/v1/products", "GET", undefined, shopA.token),
      )
    ).json();
    const productIdsA = (productsListA.data as Array<{ id: string }>).map((p) => p.id);
    expect(productIdsA).toContain(shopA.productId);
    expect(productIdsA).not.toContain(shopB.productId);

    const staffListA = await (
      await getStaff(makeJsonReq("http://localhost:3000/api/v1/staff", "GET", undefined, shopA.token))
    ).json();
    const staffIdsA = (staffListA.data.items as Array<{ id: string }>).map((u) => u.id);
    expect(staffIdsA).toContain(shopA.staffUserId);
    expect(staffIdsA).not.toContain(shopB.staffUserId);

    const csvExportRes = await exportReport(
      makeJsonReq(
        "http://localhost:3000/api/v1/reports/sales/export?preset=this_month&format=csv",
        "GET",
        undefined,
        shopA.token,
      ),
      { params: Promise.resolve({ reportType: "sales" }) },
    );
    expect(csvExportRes.status).toBe(200);
    const csvText = await csvExportRes.text();
    expect(csvText).toContain("Customer SHOP-A-01");
    expect(csvText).not.toContain("Customer SHOP-B-01");

    // Client-spoofed tenantId/storeId in body is ignored; created customer stays scoped to Shop A
    const spoofCustRes = await postCustomer(
      makeJsonReq(
        "http://localhost:3000/api/v1/customers",
        "POST",
        {
          tenantId: shopB.tenantId,
          storeId: shopB.storeId,
          name: "Spoof Body Customer",
          phone: "9899999999",
        },
        shopA.token,
        randomUUID(),
      ),
    );
    expect(spoofCustRes.status).toBe(201);
    const spoofCustId = (await spoofCustRes.json()).data.id as string;
    const storedSpoofCust = await prisma.customer.findUniqueOrThrow({ where: { id: spoofCustId } });
    expect(storedSpoofCust.tenantId).toBe(shopA.tenantId);
    expect(storedSpoofCust.storeId).toBe(shopA.storeId);

    // Cross-tenant branch switch & transfer blocked
    const switchRes = await postSwitchStore(
      makeJsonReq(
        "http://localhost:3000/api/v1/stores/switch",
        "POST",
        { targetStoreId: shopB.storeId },
        shopA.token,
      ),
    );
    expect(switchRes.status).toBe(404);
    const authAfterSwitch = await getAuthContextFromToken(shopA.token);
    expect(authAfterSwitch?.storeId).toBe(shopA.storeId);
    expect(authAfterSwitch?.tenantId).toBe(shopA.tenantId);

    const xferRes = await postTransfer(
      makeJsonReq(
        "http://localhost:3000/api/v1/stores/transfers",
        "POST",
        {
          sourceStoreId: shopA.storeId,
          destinationStoreId: shopB.storeId,
          items: [{ sourceProductId: shopA.productId, qtyBase: "1" }],
        },
        shopA.token,
        randomUUID(),
      ),
    );
    expect(xferRes.status).toBe(404);

    // Entitlement checks: max_stores = 1 blocks 2nd branch; upgrading to 2 allows it; online_store blocks CORE plan
    expect(() => requireEntitlement(authAfterSwitch!, "online_store")).toThrow(/does not include/);

    const blockedBranchRes = await postBranch(
      makeJsonReq(
        "http://localhost:3000/api/v1/stores",
        "POST",
        { name: "Alpha Branch 2", code: "ALPHA-02" },
        shopA.token,
        randomUUID(),
      ),
    );
    expect(blockedBranchRes.status).toBe(403);

    await prisma.featureEntitlement.update({
      where: {
        tenantId_featureKey: {
          tenantId: shopA.tenantId,
          featureKey: "max_stores",
        },
      },
      data: { limitValue: 2 },
    });

    const allowedBranchRes = await postBranch(
      makeJsonReq(
        "http://localhost:3000/api/v1/stores",
        "POST",
        { name: "Alpha Branch 2", code: "ALPHA-02" },
        shopA.token,
        randomUUID(),
      ),
    );
    expect(allowedBranchRes.status).toBe(201);
    const branch2Id = (await allowedBranchRes.json()).data.id as string;

    const validSwitchRes = await postSwitchStore(
      makeJsonReq(
        "http://localhost:3000/api/v1/stores/switch",
        "POST",
        { targetStoreId: branch2Id },
        shopA.token,
      ),
    );
    expect(validSwitchRes.status).toBe(200);
    expect((await getAuthContextFromToken(shopA.token))?.storeId).toBe(branch2Id);

    // Assert postProduct under spoofed body also fails cleanly if referenced Shop B category is sent
    const spoofProdRes = await postProduct(
      makeJsonReq(
        "http://localhost:3000/api/v1/products",
        "POST",
        {
          storeId: shopB.storeId,
          name: "Cross Category Hack",
          categoryId: shopB.categoryId,
          sku: "HACK-01",
          baseUnitId: (
            await prisma.unitOfMeasure.findFirstOrThrow({
              where: { storeId: shopA.storeId, code: "pcs" },
            })
          ).id,
          defaultPurchaseUnitId: (
            await prisma.unitOfMeasure.findFirstOrThrow({
              where: { storeId: shopA.storeId, code: "pcs" },
            })
          ).id,
          purchaseToBaseFactor: 1,
          defaultSaleUnitId: (
            await prisma.unitOfMeasure.findFirstOrThrow({
              where: { storeId: shopA.storeId, code: "pcs" },
            })
          ).id,
          saleToBaseFactor: 1,
          purchasePrice: "10",
          mrp: "12",
          sellingPrice: "12",
        },
        shopA.token,
        randomUUID(),
      ),
    );
    expect(spoofProdRes.status).toBe(404);
  });
});
