import { NextRequest } from "next/server";
import { requireCustomerAuth } from "@/modules/online-store/customer-auth.service";
import { reorderCustomerStoreOrder } from "@/modules/online-store/customer-orders.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string; orderId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug, orderId } = await context.params;
    const customer = await requireCustomerAuth(request);

    const res = await reorderCustomerStoreOrder({
      slug,
      customerAccountId: customer.customerAccountId,
      orderId,
    });

    return apiSuccess(res);
  } catch (err) {
    return handleApiError(err, {
      route: "POST /api/public/store/[slug]/orders/[orderId]/reorder",
    });
  }
}
