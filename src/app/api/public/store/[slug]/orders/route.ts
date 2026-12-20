import { NextRequest } from "next/server";
import { requireCustomerAuth } from "@/modules/online-store/customer-auth.service";
import {
  listCustomerOrdersQuerySchema,
  listCustomerStoreOrders,
} from "@/modules/online-store/customer-orders.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await context.params;
    const customer = await requireCustomerAuth(request);
    const rawQuery = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = listCustomerOrdersQuerySchema.parse(rawQuery);

    const result = await listCustomerStoreOrders({
      slug,
      customerAccountId: customer.customerAccountId,
      page: query.page,
      pageSize: query.pageSize,
    });

    return apiSuccess({ items: result.items }, { meta: result.meta });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/orders" });
  }
}
