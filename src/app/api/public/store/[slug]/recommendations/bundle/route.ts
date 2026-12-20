import { NextRequest } from "next/server";
import { z } from "zod";
import { getStorefrontCart } from "@/modules/online-store/cart.service";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
  getGuestCartCookieName,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { getRecommendationsBundleForStorefront } from "@/modules/recommendations/candidate-generator";
import { ALL_RECOMMENDATION_TYPES } from "@/modules/recommendations/config";
import { REC_VISITOR_COOKIE_NAME } from "@/modules/recommendations/event-tracker.service";
import type { RecommendationType } from "@/modules/recommendations/types";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError, validationError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

const bundleQuerySchema = z.object({
  sections: z.string().trim().min(1).max(200),
  productId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  excludeCart: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(12).optional().default(8),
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
    const parsed = bundleQuerySchema.parse(sp);

    const requestedTypes = parsed.sections
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s): s is RecommendationType =>
        (ALL_RECOMMENDATION_TYPES as readonly string[]).includes(s),
      );
    if (requestedTypes.length === 0) {
      throw validationError("At least one valid recommendation section is required");
    }

    const rawCustToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = rawCustToken
      ? await getCustomerContextFromToken(rawCustToken).catch(() => null)
      : null;
    const anonVisitorId = request.cookies.get(REC_VISITOR_COOKIE_NAME)?.value ?? null;
    const guestToken = request.cookies.get(getGuestCartCookieName(resolved.storeId))?.value;

    const cart = await getStorefrontCart({
      slug: resolved.dto.slug,
      customerAccountId: customer?.customerAccountId,
      guestToken,
    }).catch(() => null);

    const sections = await getRecommendationsBundleForStorefront({
      slug: resolved.dto.slug,
      sections: requestedTypes,
      productId: parsed.productId,
      categoryId: parsed.categoryId,
      cartProductIds: cart?.items.map((i) => i.productId) ?? [],
      customerAccountId: customer?.customerAccountId ?? null,
      anonVisitorId,
      excludeCart: parsed.excludeCart,
      limit: parsed.limit,
    });

    const response = apiSuccess({ sections });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/recommendations/bundle" });
  }
}
