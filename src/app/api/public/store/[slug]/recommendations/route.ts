import { NextRequest } from "next/server";
import { z } from "zod";
import { getStorefrontCart } from "@/modules/online-store/cart.service";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
  getGuestCartCookieName,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { getRecommendationsForStorefront } from "@/modules/recommendations/candidate-generator";
import { ALL_RECOMMENDATION_TYPES } from "@/modules/recommendations/config";
import { REC_VISITOR_COOKIE_NAME } from "@/modules/recommendations/event-tracker.service";
import type { RecommendationType } from "@/modules/recommendations/types";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  type: z.enum(ALL_RECOMMENDATION_TYPES as [RecommendationType, ...RecommendationType[]]),
  productId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  mode: z.enum(["bestsellers", "trending"]).optional(),
  excludeCart: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(24).optional().default(8),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const resolved = await resolvePublicStoreBySlug(slug);
    if (!resolved) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsed = querySchema.parse(sp);

    const rawCustToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = rawCustToken
      ? await getCustomerContextFromToken(rawCustToken).catch(() => null)
      : null;
    const anonVisitorId = request.cookies.get(REC_VISITOR_COOKIE_NAME)?.value ?? null;
    const guestToken = request.cookies.get(getGuestCartCookieName(resolved.storeId))?.value;

    const needsCart =
      parsed.type === "COMPLETE_YOUR_BASKET" ||
      parsed.type === "PERSONALIZED" ||
      parsed.excludeCart;

    const cart = needsCart
      ? await getStorefrontCart({
          slug: resolved.dto.slug,
          customerAccountId: customer?.customerAccountId,
          guestToken,
        }).catch(() => null)
      : null;

    const data = await getRecommendationsForStorefront({
      slug: resolved.dto.slug,
      type: parsed.type,
      productId: parsed.productId,
      categoryId: parsed.categoryId,
      mode: parsed.mode,
      cartProductIds: cart?.items.map((i) => i.productId) ?? [],
      customerAccountId: customer?.customerAccountId ?? null,
      anonVisitorId,
      excludeCart: parsed.type === "COMPLETE_YOUR_BASKET" ? true : parsed.excludeCart,
      limit: parsed.limit,
    });

    const response = apiSuccess(data);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/recommendations" });
  }
}
