import { NextRequest } from "next/server";
import { getPublicStoreProductDetail } from "@/modules/online-store/storefront.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string; productId: string }> },
) {
  try {
    const { slug, productId } = await context.params;
    const detail = await getPublicStoreProductDetail(slug, productId);
    if (!detail) {
      throw notFoundError("Product not found in this storefront");
    }
    return apiSuccess(detail);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/products/[productId]" });
  }
}
