import { NextRequest } from "next/server";
import {
  createCustomerAddress,
  customerAddressSchema,
  listCustomerAddresses,
  requireCustomerAuth,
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

    const customer = await requireCustomerAuth(request);
    const items = await listCustomerAddresses(
      customer.customerAccountId,
      store.dto.serviceablePincodes,
    );
    return apiSuccess({ items });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/store/[slug]/addresses" });
  }
}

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
    const body = await request.json();
    const input = customerAddressSchema.parse(body);
    const created = await createCustomerAddress(customer.customerAccountId, input);
    const pinSet = store.dto.serviceablePincodes;
    return apiSuccess(
      {
        ...created,
        isServiceable: pinSet.length === 0 || pinSet.includes(created.pincode),
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/addresses" });
  }
}
