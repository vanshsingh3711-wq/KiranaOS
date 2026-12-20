import { NextRequest } from "next/server";
import {
  requireCustomerAuth,
  setCustomerPassword,
  setCustomerPasswordSchema,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

export async function POST(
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
    const input = setCustomerPasswordSchema.parse(await request.json());
    const result = await setCustomerPassword({
      customerAccountId: customer.customerAccountId,
      currentPassword: input.currentPassword || undefined,
      newPassword: input.newPassword,
    });
    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, {
      route: "POST /api/public/store/[slug]/auth/password",
    });
  }
}
