import { NextRequest } from "next/server";
import { requireAnyPermission, requirePermission } from "@/modules/auth/session";
import { createExpenseCategorySchema } from "@/modules/expenses/expense.schema";
import {
  createExpenseCategory,
  listExpenseCategories,
} from "@/modules/expenses/expense.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(["expense:write", "finance:view_pnl"], request);
    const items = await listExpenseCategories(auth.storeId);
    return apiSuccess(items);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/expense-categories" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    const body = await request.json();
    const input = createExpenseCategorySchema.parse(body);

    const created = await createExpenseCategory({
      storeId: auth.storeId,
      input,
    });
    return apiSuccess(created, { status: 201 });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/expense-categories" });
  }
}
