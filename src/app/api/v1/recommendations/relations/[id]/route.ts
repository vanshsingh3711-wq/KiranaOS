import { NextRequest } from "next/server";
import { FEATURE_KEYS, requireEntitlement } from "@/modules/auth/entitlements";
import { requirePermission } from "@/modules/auth/session";
import { deleteMerchantRelation } from "@/modules/recommendations/analytics.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { validationError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      throw validationError("Invalid relation ID");
    }
    const { ipAddress } = getClientMeta(request);
    const data = await deleteMerchantRelation(
      { tenantId: auth.tenantId, storeId: auth.storeId },
      id,
      auth.userId,
      ipAddress,
    );
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "DELETE /api/v1/recommendations/relations/[id]" });
  }
}
