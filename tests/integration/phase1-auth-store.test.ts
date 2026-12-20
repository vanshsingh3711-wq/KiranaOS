import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedStoreDefaults } from "@/modules/accounting/coa-seed";
import { hashPassword } from "@/modules/auth/password";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";
import { nextDocumentNumber } from "@/modules/store/sequence";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let getBootstrapStatusRoute: () => Promise<Response>;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postLoginRoute: (req: NextRequest) => Promise<Response>;
let postLogoutRoute: (req: NextRequest) => Promise<Response>;
let getMeRoute: (req: NextRequest) => Promise<Response>;
let getStoreRoute: (req: NextRequest) => Promise<Response>;
let patchStoreRoute: (req: NextRequest) => Promise<Response>;

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeJsonRequest(
  url: string,
  method: string,
  body?: unknown,
  cookieToken?: string,
): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (cookieToken) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${cookieToken}`);
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function cleanPhase1Tables() {
  await prisma.whatsAppOutbox.deleteMany({});
  await prisma.voiceCommandLog.deleteMany({});
  await prisma.storeTransferItem.deleteMany({});
  await prisma.storeTransfer.deleteMany({});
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

describe("Phase 1 live PostgreSQL integration (Auth, Seeds, Sequences, RBAC, Store)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ GET: getBootstrapStatusRoute } = await import("@/app/api/v1/bootstrap/status/route"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postLoginRoute } = await import("@/app/api/v1/auth/login/route"));
    ({ POST: postLogoutRoute } = await import("@/app/api/v1/auth/logout/route"));
    ({ GET: getMeRoute } = await import("@/app/api/v1/auth/me/route"));
    ({ GET: getStoreRoute, PATCH: patchStoreRoute } = await import("@/app/api/v1/store/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanPhase1Tables();
  });

  afterAll(async () => {
    await cleanPhase1Tables();
    await prisma.$disconnect();
  });

  it("bootstraps initial owner once, seeds defaults idempotently, and blocks second bootstrap", async () => {
    const statusBefore = await getBootstrapStatusRoute();
    expect(statusBefore.status).toBe(200);
    const beforeJson = (await statusBefore.json()) as {
      ok: boolean;
      data: { needsInitialSetup: boolean };
    };
    expect(beforeJson.data.needsInitialSetup).toBe(true);

    const bootstrapReq = makeJsonRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
      businessName: "Shree Ganesh Traders",
      storeName: "Ganesh Kirana Store",
      phone: "9876543210",
      address: "Main Road, Pune",
      gstRegistrationType: "UNREGISTERED",
      gstin: "",
      defaultLocale: "mr",
      ownerName: "Ramesh Kulkarni",
      username: "ramesh",
      password: "StrongPassword123",
    });
    const createdRes = await postBootstrapOwnerRoute(bootstrapReq);
    expect(createdRes.status).toBe(201);
    const sessionToken = extractSessionCookie(createdRes);
    expect(sessionToken.length).toBeGreaterThan(20);

    const statusAfter = await getBootstrapStatusRoute();
    const afterJson = (await statusAfter.json()) as { data: { needsInitialSetup: boolean } };
    expect(afterJson.data.needsInitialSetup).toBe(false);

    // Second bootstrap must be blocked
    const secondRes = await postBootstrapOwnerRoute(
      makeJsonRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Attacker Biz",
        storeName: "Attacker Store",
        ownerName: "Attacker",
        username: "attacker",
        password: "StrongPassword123",
      }),
    );
    expect(secondRes.status).toBe(409);

    // Verify seeded accounts, expense categories, and units, and idempotent re-seed
    const store = await prisma.store.findFirstOrThrow();
    await prisma.$transaction((tx) => seedStoreDefaults(tx, store.id));

    expect(await prisma.account.count({ where: { storeId: store.id } })).toBe(16);
    expect(await prisma.expenseCategory.count({ where: { storeId: store.id } })).toBe(8);
    expect(await prisma.unitOfMeasure.count({ where: { storeId: store.id } })).toBe(9);

    // Verify authenticated /me works with cookie
    const meRes = await getMeRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/me", "GET", undefined, sessionToken),
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      data: { user: { username: string; role: string } };
    };
    expect(meJson.data.user.username).toBe("ramesh");
    expect(meJson.data.user.role).toBe("OWNER");
  });

  it("generates unique sequential fiscal document numbers under concurrency", async () => {
    await postBootstrapOwnerRoute(
      makeJsonRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Test Biz",
        storeName: "Test Store",
        ownerName: "Owner",
        username: "owner1",
        password: "Password123",
      }),
    );
    const store = await prisma.store.findFirstOrThrow();
    const fixedDate = new Date("2026-12-18T10:00:00.000+05:30");

    const numbers = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        prisma.$transaction((tx) => nextDocumentNumber(tx, store.id, "SALE_INV", fixedDate)),
      ),
    );

    const sorted = [...numbers].sort();
    expect(sorted).toEqual([
      "INV-FY26-27-000001",
      "INV-FY26-27-000002",
      "INV-FY26-27-000003",
      "INV-FY26-27-000004",
      "INV-FY26-27-000005",
    ]);
  });

  it("enforces login rate limit, session logout revocation, disabled user lockout, and RBAC on store settings", async () => {
    await postBootstrapOwnerRoute(
      makeJsonRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        businessName: "Kirana Biz",
        storeName: "Main Kirana",
        ownerName: "Owner One",
        username: "owner1",
        password: "OwnerPassword1",
      }),
    );
    const store = await prisma.store.findFirstOrThrow();

    // Create a Cashier user in DB
    const cashierHash = await hashPassword("CashierPass1");
    const cashier = await prisma.user.create({
      data: {
        storeId: store.id,
        fullName: "Amit Cashier",
        username: "amit",
        passwordHash: cashierHash,
        role: "CASHIER",
        isActive: true,
      },
    });

    // Unauthenticated access rejected
    const unauthStore = await getStoreRoute(
      makeJsonRequest("http://localhost:3000/api/v1/store", "GET"),
    );
    expect(unauthStore.status).toBe(401);

    // Rate limit after 5 failed attempts for amit
    for (let i = 0; i < 5; i += 1) {
      const failRes = await postLoginRoute(
        makeJsonRequest("http://localhost:3000/api/v1/auth/login", "POST", {
          username: "amit",
          password: "WrongPassword",
        }),
      );
      expect(failRes.status).toBe(401);
    }
    const rateLimitedRes = await postLoginRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        username: "amit",
        password: "CashierPass1",
      }),
    );
    expect(rateLimitedRes.status).toBe(429);

    resetAllLoginRateLimits();

    // Login as Cashier succeeds
    const cashierLoginRes = await postLoginRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        username: "amit",
        password: "CashierPass1",
      }),
    );
    expect(cashierLoginRes.status).toBe(200);
    const cashierToken = extractSessionCookie(cashierLoginRes);

    // Cashier can read store profile but receives 403 on PATCH /api/v1/store
    const cashierGetStore = await getStoreRoute(
      makeJsonRequest("http://localhost:3000/api/v1/store", "GET", undefined, cashierToken),
    );
    expect(cashierGetStore.status).toBe(200);

    const cashierPatchStore = await patchStoreRoute(
      makeJsonRequest(
        "http://localhost:3000/api/v1/store",
        "PATCH",
        {
          name: "Hacked Name",
          gstRegistrationType: "UNREGISTERED",
          defaultLocale: "en",
          allowNegativeStock: true,
          expiryAlertDays: 30,
          defaultMinStock: 5,
        },
        cashierToken,
      ),
    );
    expect(cashierPatchStore.status).toBe(403);

    // Disabling user immediately invalidates existing session
    await prisma.user.update({ where: { id: cashier.id }, data: { isActive: false } });
    const disabledMe = await getMeRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/me", "GET", undefined, cashierToken),
    );
    expect(disabledMe.status).toBe(401);

    // Owner updates store profile & writes AuditLog
    const ownerLoginRes = await postLoginRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/login", "POST", {
        username: "owner1",
        password: "OwnerPassword1",
      }),
    );
    expect(ownerLoginRes.status).toBe(200);
    const ownerToken = extractSessionCookie(ownerLoginRes);

    const ownerPatchRes = await patchStoreRoute(
      makeJsonRequest(
        "http://localhost:3000/api/v1/store",
        "PATCH",
        {
          name: "Updated Kirana",
          phone: "9999988888",
          gstRegistrationType: "REGULAR",
          gstin: "27ABCDE1234F1Z5",
          defaultLocale: "hi",
          allowNegativeStock: false,
          expiryAlertDays: 45,
          defaultMinStock: 10,
        },
        ownerToken,
      ),
    );
    expect(ownerPatchRes.status).toBe(200);

    const logs = await prisma.auditLog.findMany({ where: { storeId: store.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe("STORE_SETTINGS_CHANGED");

    // Logout revokes owner session
    const logoutRes = await postLogoutRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/logout", "POST", undefined, ownerToken),
    );
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await getMeRoute(
      makeJsonRequest("http://localhost:3000/api/v1/auth/me", "GET", undefined, ownerToken),
    );
    expect(afterLogoutMe.status).toBe(401);
  });
});
