import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { voidExpenseSchema } from "@/modules/expenses/expense.schema";
import { voidExpense } from "@/modules/expenses/expense.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid expense ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("expense:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const { id } = await context.params;
    const expenseId = idSchema.parse(id);
    const body = await request.json();
    const input = voidExpenseSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await voidExpense({
      storeId: auth.storeId,
      expenseId,
      actorUserId: auth.userId,
      idempotencyKey,
      reason: input.reason,
      ipAddress,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/expenses/[id]/void" });
  }
}
