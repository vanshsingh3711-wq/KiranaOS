import { describe, expect, it, vi } from "vitest";
import type { DbTransactionClient } from "@/shared/db/prisma";
import { DomainError } from "@/shared/errors/domain-error";
import {
  hashRequestPayload,
  requireIdempotencyKey,
  withIdempotency,
} from "@/shared/idempotency/idempotency";

function createInMemoryIdempotencyTx() {
  const store = new Map<
    string,
    {
      storeId: string;
      key: string;
      endpoint: string;
      requestHash: string;
      statusCode: number;
      responseJson: unknown;
      expiresAt: Date;
    }
  >();

  return {
    idempotencyRecord: {
      findUnique: vi.fn(
        async (args: {
          where: { storeId_key_endpoint: { storeId: string; key: string; endpoint: string } };
        }) => {
          const { storeId, key, endpoint } = args.where.storeId_key_endpoint;
          return store.get(`${storeId}:${key}:${endpoint}`) ?? null;
        },
      ),
      create: vi.fn(
        async (args: {
          data: {
            storeId: string;
            key: string;
            endpoint: string;
            requestHash: string;
            statusCode: number;
            responseJson: unknown;
            expiresAt: Date;
          };
        }) => {
          const d = args.data;
          store.set(`${d.storeId}:${d.key}:${d.endpoint}`, d);
          return d;
        },
      ),
    },
  } as unknown as DbTransactionClient;
}

describe("shared/idempotency", () => {
  it("produces identical SHA-256 hash regardless of object key order", () => {
    const h1 = hashRequestPayload({ amount: "100.00", items: [{ sku: "A", qty: 2 }] });
    const h2 = hashRequestPayload({ items: [{ qty: 2, sku: "A" }], amount: "100.00" });
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });

  it("validates Idempotency-Key header bounds", () => {
    expect(() => requireIdempotencyKey(null)).toThrow(DomainError);
    expect(() => requireIdempotencyKey("short")).toThrow(DomainError);
    expect(requireIdempotencyKey("  12345678-abcd  ")).toBe("12345678-abcd");
  });

  it("executes once and replays cached response for identical payload", async () => {
    const tx = createInMemoryIdempotencyTx();
    const execute = vi.fn(async () => ({ invoiceNumber: "INV-001" }));

    const first = await withIdempotency(tx, {
      storeId: "store-1",
      key: "idem-key-0001",
      endpoint: "POST:/api/v1/sales",
      payload: { total: "250.00", items: [1, 2] },
      execute,
    });
    expect(first.replayed).toBe(false);
    expect(first.statusCode).toBe(201);
    expect(first.data).toEqual({ invoiceNumber: "INV-001" });

    const second = await withIdempotency(tx, {
      storeId: "store-1",
      key: "idem-key-0001",
      endpoint: "POST:/api/v1/sales",
      payload: { items: [1, 2], total: "250.00" },
      execute,
    });
    expect(second.replayed).toBe(true);
    expect(second.statusCode).toBe(201);
    expect(second.data).toEqual({ invoiceNumber: "INV-001" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("throws 409 conflict when same key is reused with different payload", async () => {
    const tx = createInMemoryIdempotencyTx();
    await withIdempotency(tx, {
      storeId: "store-1",
      key: "idem-key-0002",
      endpoint: "POST:/api/v1/sales",
      payload: { total: "100.00" },
      execute: async () => ({ ok: true }),
    });

    await expect(
      withIdempotency(tx, {
        storeId: "store-1",
        key: "idem-key-0002",
        endpoint: "POST:/api/v1/sales",
        payload: { total: "200.00" },
        execute: async () => ({ ok: true }),
      }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD",
      statusCode: 409,
    });
  });
});
