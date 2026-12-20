import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requireMerchantContext } from "@/modules/auth/session";
import {
  listMerchantOnlineOrders,
  listMerchantOrdersQuerySchema,
} from "@/modules/online-orders/merchant-orders.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireMerchantContext("pos:sell", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);

    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listMerchantOrdersQuerySchema.parse(rawQuery);
    const result = await listMerchantOnlineOrders({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      query,
    });

    return apiSuccess(
      { items: result.items, countsByStatus: result.countsByStatus },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/online-orders" });
  }
}
