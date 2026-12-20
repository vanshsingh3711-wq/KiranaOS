import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { switchSessionStore, switchStoreSchema } from "@/modules/store/multistore.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("store:settings", request);
    const body = await request.json();
    const input = switchStoreSchema.parse(body);

    const switched = await switchSessionStore({
      sessionId: auth.sessionId,
      userId: auth.userId,
      tenantId: auth.tenantId,
      role: auth.role,
      currentStoreId: auth.storeId,
      targetStoreId: input.targetStoreId,
    });

    return apiSuccess(switched);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/stores/switch" });
  }
}
