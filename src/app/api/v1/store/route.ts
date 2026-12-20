import { NextRequest } from "next/server";
import { requireAuth, requirePermission } from "@/modules/auth/session";
import { updateStoreSchema } from "@/modules/store/schema";
import { getStoreProfile, updateStoreProfile } from "@/modules/store/service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    const store = await getStoreProfile(auth.storeId);
    return apiSuccess(store);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/store" });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    const body = await request.json();
    const input = updateStoreSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const updated = await updateStoreProfile(auth.storeId, auth.userId, input, ipAddress);
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/store" });
  }
}
