import { NextRequest } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
  requireCustomerAuth,
  updateCustomerProfile,
  updateCustomerProfileSchema,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const rawToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const ctx = await getCustomerContextFromToken(rawToken);
    return apiSuccess({
      customerAccount: ctx
        ? {
            id: ctx.customerAccountId,
            phone: ctx.phone,
            fullName: ctx.fullName,
            email: ctx.email,
          }
        : null,
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/auth/me" });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const customer = await requireCustomerAuth(request);
    const body = await request.json();
    const input = updateCustomerProfileSchema.parse(body);
    const updated = await updateCustomerProfile(customer.customerAccountId, input);
    return apiSuccess({ customerAccount: updated });
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/public/store/[slug]/auth/me" });
  }
}
