import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { withIdempotency } from "@/shared/idempotency/idempotency";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let getHealth: () => Promise<Response>;

describe("Phase 0 live PostgreSQL integration", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ GET: getHealth } = await import("@/app/api/health/route"));
  });

  beforeEach(async () => {
    await prisma.idempotencyRecord.deleteMany({});
  });

  afterAll(async () => {
    await prisma.idempotencyRecord.deleteMany({});
    await prisma.store.deleteMany({ where: { code: { startsWith: "P0-" } } });
    await prisma.business.deleteMany({ where: { name: { startsWith: "Phase0 Test Shop" } } });
    await prisma.$disconnect();
  });

  async function createTestStore(): Promise<string> {
    const biz = await prisma.business.create({
      data: { name: `Phase0 Test Shop ${randomUUID().slice(0, 8)}` },
    });
    const store = await prisma.store.create({
      data: {
        businessId: biz.id,
        name: "Phase0 Store",
        code: `P0-${randomUUID().slice(0, 6)}`,
      },
    });
    return store.id;
  }

  it("GET /api/health returns 200 connected against PostgreSQL", async () => {
    const res = await getHealth();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      data: {
        status: "ok",
        db: "connected",
      },
    });
  });

  it("persists IdempotencyRecord, replays identical requests, and rejects payload mismatch", async () => {
    const storeId = await createTestStore();
    const key = `tx-${randomUUID()}`;
    const endpoint = "POST:/api/v1/sales";
    let calls = 0;

    const first = await prisma.$transaction((tx) =>
      withIdempotency(tx, {
        storeId,
        key,
        endpoint,
        payload: { total: "450.00", customerId: "c1" },
        execute: async () => {
          calls += 1;
          return { invoiceNumber: "INV-2026-000001" };
        },
      }),
    );

    expect(first.replayed).toBe(false);
    expect(first.statusCode).toBe(201);
    expect(first.data).toEqual({ invoiceNumber: "INV-2026-000001" });
    expect(calls).toBe(1);

    const replay = await prisma.$transaction((tx) =>
      withIdempotency(tx, {
        storeId,
        key,
        endpoint,
        payload: { customerId: "c1", total: "450.00" },
        execute: async () => {
          calls += 1;
          return { invoiceNumber: "SHOULD-NOT-RUN" };
        },
      }),
    );

    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual({ invoiceNumber: "INV-2026-000001" });
    expect(calls).toBe(1);

    await expect(
      prisma.$transaction((tx) =>
        withIdempotency(tx, {
          storeId,
          key,
          endpoint,
          payload: { customerId: "c1", total: "455.00" },
          execute: async () => ({ invoiceNumber: "SHOULD-NOT-RUN" }),
        }),
      ),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD",
      statusCode: 409,
    });
  });

  it("rolls back IdempotencyRecord cleanly when transaction execution throws", async () => {
    const storeId = await createTestStore();
    const key = `tx-${randomUUID()}`;
    const endpoint = "POST:/api/v1/sales";

    await expect(
      prisma.$transaction((tx) =>
        withIdempotency(tx, {
          storeId,
          key,
          endpoint,
          payload: { total: "100.00" },
          execute: async () => {
            throw new Error("Simulated mid-transaction failure");
          },
        }),
      ),
    ).rejects.toThrow("Simulated mid-transaction failure");

    const count = await prisma.idempotencyRecord.count({ where: { storeId, key } });
    expect(count).toBe(0);
  });
});
