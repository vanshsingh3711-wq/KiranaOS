import { describe, expect, it } from "vitest";
import { z } from "zod";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import {
  businessRuleError,
  conflictError,
  forbiddenError,
} from "@/shared/errors/domain-error";

describe("shared/api/response and domain errors", () => {
  it("builds standard success envelope with pagination meta", async () => {
    const res = apiSuccess([{ id: "1" }], {
      status: 201,
      meta: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ok: boolean; data: unknown[]; meta: { total: number } };
    expect(json.ok).toBe(true);
    expect(json.data).toHaveLength(1);
    expect(json.meta.total).toBe(1);
  });

  it("maps ZodError to 400 VALIDATION_ERROR", async () => {
    const parsed = z.object({ qty: z.number().positive() }).safeParse({ qty: -1 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const res = handleApiError(parsed.error, { requestId: "req_test_zod" });
      expect(res.status).toBe(400);
      const json = (await res.json()) as { ok: boolean; error: { code: string; requestId: string } };
      expect(json.ok).toBe(false);
      expect(json.error.code).toBe("VALIDATION_ERROR");
      expect(json.error.requestId).toBe("req_test_zod");
    }
  });

  it("maps DomainError variants to expected status codes", async () => {
    const stockRes = handleApiError(
      businessRuleError("INSUFFICIENT_STOCK", "Only 4 pcs left", { available: "4.000" }),
      { requestId: "req_stock" },
    );
    expect(stockRes.status).toBe(422);
    const stockJson = (await stockRes.json()) as { error: { code: string } };
    expect(stockJson.error.code).toBe("INSUFFICIENT_STOCK");

    const conflictRes = handleApiError(
      conflictError("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD", "Payload mismatch"),
      { requestId: "req_idem" },
    );
    expect(conflictRes.status).toBe(409);

    const forbiddenRes = handleApiError(forbiddenError(), { requestId: "req_rb" });
    expect(forbiddenRes.status).toBe(403);
  });

  it("hides internal stack details on unexpected errors", async () => {
    const res = handleApiError(new Error("DB password leaked in stack"), {
      requestId: "req_500",
    });
    expect(res.status).toBe(500);
    const json = (await res.json()) as { error: { code: string; message: string } };
    expect(json.error.code).toBe("INTERNAL_ERROR");
    expect(json.error.message).not.toContain("password");
  });
});
