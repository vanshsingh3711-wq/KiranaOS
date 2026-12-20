import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  getStarterPackForStore,
  importStarterPackProducts,
  importStarterPackSchema,
} from "@/modules/catalog/starter-pack.service";
import { hasPermission } from "@/modules/auth/permissions";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const data = await getStarterPackForStore(auth.storeId);
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/products/starter-pack" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    const body = await request.json();
    const input = importStarterPackSchema.parse(body);

    const result = await importStarterPackProducts({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      canViewCost: hasPermission(auth.role, "product:view_cost"),
      input,
    });
    return apiSuccess(result, { status: 201 });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/products/starter-pack" });
  }
}
