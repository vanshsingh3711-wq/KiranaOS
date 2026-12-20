import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requirePermission } from "@/modules/auth/session";
import {
  createMerchantRelation,
  createProductRelationSchema,
  listMerchantRelations,
} from "@/modules/recommendations/analytics.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const items = await listMerchantRelations({ tenantId: auth.tenantId, storeId: auth.storeId });
    return apiSuccess({ items });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/recommendations/relations" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { ipAddress } = getClientMeta(request);
    const body = createProductRelationSchema.parse(await request.json());
    const item = await createMerchantRelation(
      { tenantId: auth.tenantId, storeId: auth.storeId },
      body,
      auth.userId,
      ipAddress,
    );
    return apiSuccess(item, { status: 201 });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/recommendations/relations" });
  }
}
