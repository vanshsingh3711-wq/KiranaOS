import { NextRequest } from "next/server";
import { requireAnyPermission, requirePermission } from "@/modules/auth/session";
import {
  createExpenseSchema,
  listExpensesQuerySchema,
} from "@/modules/expenses/expense.schema";
import { createExpense, listExpenses } from "@/modules/expenses/expense.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { requireIdempotencyKey } from "@/shared/idempotency/idempotency";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(["expense:write", "finance:view_pnl"], request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listExpensesQuerySchema.parse(rawQuery);

    const result = await listExpenses(auth.storeId, query);
    return apiSuccess(
      { items: result.items, summary: result.summary },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/expenses" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("expense:write", request);
    const idempotencyKey = requireIdempotencyKey(request.headers.get("idempotency-key"));
    const body = await request.json();
    const input = createExpenseSchema.parse(body);

    const result = await createExpense({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input,
    });

    return apiSuccess(result.data, {
      status: result.statusCode,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/expenses" });
  }
}
