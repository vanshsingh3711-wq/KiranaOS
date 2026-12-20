import { NextRequest } from "next/server";
import { getPublicStoreOverview } from "@/modules/online-store/storefront.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const overview = await getPublicStoreOverview(slug);
    if (!overview) {
      throw notFoundError("Online storefront not found or unavailable");
    }
    return apiSuccess(overview);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]" });
  }
}
