import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { updateCategorySchema } from "@/modules/catalog/category.schema";
import { updateCategory } from "@/modules/catalog/category.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

const idParamSchema = z.string().uuid("Invalid category ID");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    const { id } = await context.params;
    const categoryId = idParamSchema.parse(id);

    const body = await request.json();
    const input = updateCategorySchema.parse(body);

    const updated = await updateCategory(auth.storeId, categoryId, input);
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/categories/[id]" });
  }
}
