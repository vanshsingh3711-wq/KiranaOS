import { NextRequest } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requirePermission } from "@/modules/auth/session";
import { getProductById } from "@/modules/catalog/product.queries";
import { updateProductSchema } from "@/modules/catalog/product.schema";
import { updateProduct } from "@/modules/catalog/product.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idParamSchema = z.string().uuid("Invalid product ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("product:read", request);
    const { id } = await context.params;
    const productId = idParamSchema.parse(id);
    const canViewCost = hasPermission(auth.role, "product:view_cost");

    const product = await getProductById(auth.storeId, productId, canViewCost);
    return apiSuccess(product);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/products/[id]" });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("product:write", request);
    const { id } = await context.params;
    const productId = idParamSchema.parse(id);
    const body = await request.json();
    const input = updateProductSchema.parse(body);
    const canViewCost = hasPermission(auth.role, "product:view_cost");
    const { ipAddress } = getClientMeta(request);

    const updated = await updateProduct({
      storeId: auth.storeId,
      productId,
      actorUserId: auth.userId,
      input,
      canViewCost,
      ipAddress,
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/products/[id]" });
  }
}
