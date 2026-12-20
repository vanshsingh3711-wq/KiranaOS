import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { createCategorySchema } from "@/modules/catalog/category.schema";
import { createCategory, listCategories } from "@/modules/catalog/category.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const includeInactive = request.nextUrl.searchParams.get("includeInactive") === "true";
    const items = await listCategories(auth.storeId, includeInactive);
    return apiSuccess(items);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/categories" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    const body = await request.json();
    const input = createCategorySchema.parse(body);

    const created = await createCategory(auth.storeId, input);
    return apiSuccess(created, { status: 201 });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/categories" });
  }
}
