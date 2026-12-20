import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { getCurrentCashRegisterState } from "@/modules/cashbook/register.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("pos:sell", request);
    const state = await getCurrentCashRegisterState(auth.storeId);
    return apiSuccess(state);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/cash-register/current" });
  }
}
