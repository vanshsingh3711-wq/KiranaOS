import { NextRequest } from "next/server";
import { requireAnyPermission } from "@/modules/auth/session";
import { cashbookQuerySchema } from "@/modules/cashbook/register.schema";
import { listCashbookEntries } from "@/modules/cashbook/register.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAnyPermission(
      ["finance:view_pnl", "cashbook:close_day", "cashbook:owner_equity"],
      request,
    );
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = cashbookQuerySchema.parse(rawQuery);

    const result = await listCashbookEntries(auth.storeId, query);
    return apiSuccess(
      { items: result.items, summary: result.summary },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/cashbook" });
  }
}
