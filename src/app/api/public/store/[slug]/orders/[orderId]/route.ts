import { NextRequest } from "next/server";
import { requireCustomerAuth } from "@/modules/online-store/customer-auth.service";
import { getCustomerStoreOrderDetail } from "@/modules/online-store/customer-orders.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string; orderId: string }> },
) {
  try {
    const { slug, orderId } = await context.params;
    const customer = await requireCustomerAuth(request);
    const order = await getCustomerStoreOrderDetail({
      slug,
      customerAccountId: customer.customerAccountId,
      orderId,
    });
    return apiSuccess(order);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/orders/[orderId]" });
  }
}
