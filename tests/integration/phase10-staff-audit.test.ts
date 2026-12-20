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
let postLoginRoute: (req: NextRequest) => Promise<Response>;
let getAuthMeRoute: (req: NextRequest) => Promise<Response>;
let getDashboardRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postVoidSaleRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;

let getStaffRoute: (req: NextRequest) => Promise<Response>;
let postStaffRoute: (req: NextRequest) => Promise<Response>;
let patchStaffByIdRoute: (
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) => Promise<Response>;
let getStaffActivityRoute: (req: NextRequest) => Promise<Response>;
let getAuditLogsRoute: (req: NextRequest) => Promise<Response>;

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

describe("Phase 10 live PostgreSQL integration (Staff Management, Session Revocation, Activity & Audit Log)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ GET: getAuthMeRoute } = await import("@/app/api/v1/auth/me/route"));
    ({ GET: getDashboardRoute } = await import("@/app/api/v1/dashboard/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postVoidSaleRoute } = await import("@/app/api/v1/sales/[id]/void/route"));

    ({ GET: getStaffRoute, POST: postStaffRoute } = await import("@/app/api/v1/staff/route"));
    ({ PATCH: patchStaffByIdRoute } = await import("@/app/api/v1/staff/[id]/route"));
    ({ GET: getStaffActivityRoute } = await import("@/app/api/v1/staff/activity/route"));
    ({ GET: getAuditLogsRoute } = await import("@/app/api/v1/audit-logs/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("manages staff roles, revokes sessions on deactivation/password reset, tracks activity, and exposes filterable audit diffs", async () => {
    // 1. Bootstrap Owner
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase10 Kirana Co",
          storeName: "Samarth Bazar",
          ownerName: "Pravin Shinde",
          username: "owner10",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const ownerUser = await prisma.user.findFirstOrThrow({ where: { username: "owner10" } });

    // 2. Owner creates MANAGER and CASHIER accounts
    const mgrCreateRes = await postStaffRoute(
      makeRequest("http://localhost:3000/api/v1/staff", "POST", {
        cookie: ownerCookie,
        body: {
          fullName: "Sneha Manager",
          username: "manager10",
          password: "ManagerPass1",
          role: "MANAGER",
          maxDiscountPct: 15,
        },
      }),
    );
    expect(mgrCreateRes.status).toBe(201);
    const manager = (await mgrCreateRes.json()).data;

    const cashCreateRes = await postStaffRoute(
      makeRequest("http://localhost:3000/api/v1/staff", "POST", {
        cookie: ownerCookie,
        body: {
          fullName: "Amol Cashier",
          username: "cashier10",
          password: "CashierPass1",
          role: "CASHIER",
          maxDiscountPct: 10,
        },
      }),
    );
    expect(cashCreateRes.status).toBe(201);
    const cashier = (await cashCreateRes.json()).data;

    // Login MANAGER and CASHIER (+ 1 intentional failed login for CASHIER)
    const mgrLoginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "manager10", password: "ManagerPass1" },
      }),
    );
    expect(mgrLoginRes.status).toBe(200);
    const managerCookie = extractSessionCookie(mgrLoginRes);

    await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier10", password: "WrongPassword" },
      }),
    );
    const cashLoginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier10", password: "CashierPass1" },
      }),
    );
    expect(cashLoginRes.status).toBe(200);
    const cashierCookie = extractSessionCookie(cashLoginRes);

    // 3. RBAC enforcement: Non-Owners (MANAGER and CASHIER) cannot manage staff
    for (const nonOwnerCookie of [managerCookie, cashierCookie]) {
      expect(
        (
          await getStaffRoute(
            makeRequest("http://localhost:3000/api/v1/staff", "GET", { cookie: nonOwnerCookie }),
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await postStaffRoute(
            makeRequest("http://localhost:3000/api/v1/staff", "POST", {
              cookie: nonOwnerCookie,
              body: {
                fullName: "Rogue Staff",
                username: "rogue",
                password: "Password123",
                role: "CASHIER",
              },
            }),
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await patchStaffByIdRoute(
            makeRequest(`http://localhost:3000/api/v1/staff/${cashier.id}`, "PATCH", {
              cookie: nonOwnerCookie,
              body: { maxDiscountPct: 50 },
            }),
            { params: Promise.resolve({ id: cashier.id }) },
          )
        ).status,
      ).toBe(403);
    }

    // 4. Cashier performs a sale, Owner voids a second sale -> feeds Activity + Audit Logs
    const units = (
      await (
        await getUnitsRoute(
          makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;
    const catId = (
      await (
        await postCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/categories", "POST", {
            cookie: ownerCookie,
            body: { name: "Snacks" },
          }),
        )
      ).json()
    ).data.id as string;

    const prod = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Namkeen 200g",
              sku: "NAM-200",
              categoryId: catId,
              baseUnitId: pktId,
              defaultPurchaseUnitId: pktId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pktId,
              saleToBaseFactor: 1,
              purchasePrice: "30.00",
              mrp: "50.00",
              sellingPrice: "50.00",
              gstRate: "0.00",
            },
          }),
        )
      ).json()
    ).data;

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: prod.id, unitId: pktId, qty: "20", unitCost: "30.00" },
      }),
    );

    const s1Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          items: [{ productId: prod.id, unitId: pktId, unitQty: "3" }],
          payments: [{ paymentMethod: "CASH", amount: "150.00" }],
        },
      }),
    );
    expect(s1Res.status).toBe(201);

    const s2Res = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: cashierCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          items: [{ productId: prod.id, unitId: pktId, unitQty: "1" }],
          payments: [{ paymentMethod: "CASH", amount: "50.00" }],
        },
      }),
    );
    const s2Id = (await s2Res.json()).data.id as string;

    expect(
      (
        await postVoidSaleRoute(
          makeRequest(`http://localhost:3000/api/v1/sales/${s2Id}/void`, "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { reason: "Customer cancelled at counter" },
          }),
          { params: Promise.resolve({ id: s2Id }) },
        )
      ).status,
    ).toBe(200);

    // 5. Verify Activity Summary & RBAC (MANAGER allowed, CASHIER forbidden)
    const actMgrRes = await getStaffActivityRoute(
      makeRequest("http://localhost:3000/api/v1/staff/activity", "GET", { cookie: managerCookie }),
    );
    expect(actMgrRes.status).toBe(200);
    const actData = (await actMgrRes.json()).data;
    const cashierMetric = actData.staffMetrics.find(
      (m: { userId: string }) => m.userId === cashier.id,
    );
    expect(cashierMetric.salesCount).toBe(1);
    expect(cashierMetric.salesTotal).toBe("150.00");
    const ownerMetric = actData.staffMetrics.find(
      (m: { userId: string }) => m.userId === ownerUser.id,
    );
    expect(ownerMetric.voidCount).toBe(1);
    expect(actData.loginHistory.some((h: { success: boolean }) => h.success === false)).toBe(true);

    expect(
      (
        await getStaffActivityRoute(
          makeRequest("http://localhost:3000/api/v1/staff/activity", "GET", {
            cookie: cashierCookie,
          }),
        )
      ).status,
    ).toBe(403);

    // 6. Password reset revokes active session & does not leak secrets into AuditLog
    const resetRes = await patchStaffByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/staff/${cashier.id}`, "PATCH", {
        cookie: ownerCookie,
        body: { newPassword: "NewCashierPass2", maxDiscountPct: 12, reason: "Shift upgrade" },
      }),
      { params: Promise.resolve({ id: cashier.id }) },
    );
    expect(resetRes.status).toBe(200);

    // Old cashier cookie is now invalid (401)
    expect(
      (
        await getAuthMeRoute(
          makeRequest("http://localhost:3000/api/v1/auth/me", "GET", { cookie: cashierCookie }),
        )
      ).status,
    ).toBe(401);

    // Log in with new password
    const reloginRes = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier10", password: "NewCashierPass2" },
      }),
    );
    expect(reloginRes.status).toBe(200);
    const freshCashierCookie = extractSessionCookie(reloginRes);

    // 7. Deactivate CASHIER -> active session cookie IMMEDIATELY returns 401!
    const deactivateRes = await patchStaffByIdRoute(
      makeRequest(`http://localhost:3000/api/v1/staff/${cashier.id}`, "PATCH", {
        cookie: ownerCookie,
        body: { isActive: false, reason: "Resigned" },
      }),
      { params: Promise.resolve({ id: cashier.id }) },
    );
    expect(deactivateRes.status).toBe(200);
    expect((await deactivateRes.json()).data.activeSessionsCount).toBe(0);

    expect(
      (
        await getAuthMeRoute(
          makeRequest("http://localhost:3000/api/v1/auth/me", "GET", {
            cookie: freshCashierCookie,
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await getDashboardRoute(
          makeRequest("http://localhost:3000/api/v1/dashboard", "GET", {
            cookie: freshCashierCookie,
          }),
        )
      ).status,
    ).toBe(401);

    // Disabled user cannot log back in
    const disabledLogin = await postLoginRoute(
      makeRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        body: { username: "cashier10", password: "NewCashierPass2" },
      }),
    );
    expect([401, 403]).toContain(disabledLogin.status);

    // 8. Self-deactivation & last-owner demotion blocked
    expect(
      (
        await patchStaffByIdRoute(
          makeRequest(`http://localhost:3000/api/v1/staff/${ownerUser.id}`, "PATCH", {
            cookie: ownerCookie,
            body: { isActive: false },
          }),
          { params: Promise.resolve({ id: ownerUser.id }) },
        )
      ).status,
    ).toBe(409);

    expect(
      (
        await patchStaffByIdRoute(
          makeRequest(`http://localhost:3000/api/v1/staff/${ownerUser.id}`, "PATCH", {
            cookie: ownerCookie,
            body: { role: "MANAGER" },
          }),
          { params: Promise.resolve({ id: ownerUser.id }) },
        )
      ).status,
    ).toBe(409);

    // 9. Audit Log Explorer filters & secret-redaction checks
    const auditStaffRes = await getAuditLogsRoute(
      makeRequest("http://localhost:3000/api/v1/audit-logs?action=STAFF_CHANGED", "GET", {
        cookie: managerCookie,
      }),
    );
    expect(auditStaffRes.status).toBe(200);
    const auditData = (await auditStaffRes.json()).data;
    expect(auditData.items.length).toBeGreaterThanOrEqual(4);
    const rawAuditString = JSON.stringify(auditData.items);
    expect(rawAuditString).not.toContain("NewCashierPass2");
    expect(rawAuditString).not.toContain("CashierPass1");
    expect(rawAuditString).not.toContain("$argon2id$");

    // Audit includes SALE_VOIDED too
    const auditVoidRes = await getAuditLogsRoute(
      makeRequest("http://localhost:3000/api/v1/audit-logs?action=SALE_VOIDED", "GET", {
        cookie: ownerCookie,
      }),
    );
    expect(auditVoidRes.status).toBe(200);
    expect((await auditVoidRes.json()).data.items).toHaveLength(1);

    // Suppress unused variable warning cleanly
    expect(manager.id).toBeTruthy();
  }, 30_000);
});
