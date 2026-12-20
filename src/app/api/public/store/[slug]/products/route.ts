import { NextRequest } from "next/server";
import {
  listPublicStoreProducts,
  publicProductsQuerySchema,
} from "@/modules/online-store/storefront.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = publicProductsQuerySchema.parse(rawQuery);
    const result = await listPublicStoreProducts(slug, query);
    return apiSuccess(
      { store: result.store, items: result.items },
      { meta: result.meta },
    );
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/products" });
  }
}
