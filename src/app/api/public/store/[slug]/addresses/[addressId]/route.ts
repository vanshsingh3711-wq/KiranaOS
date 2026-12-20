import { NextRequest } from "next/server";
import { z } from "zod";
import {
  customerAddressSchema,
  deleteCustomerAddress,
  requireCustomerAuth,
  updateCustomerAddress,
} from "@/modules/online-store/customer-auth.service";
import { resolvePublicStoreBySlug } from "@/modules/online-store/storefront.queries";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid address ID");

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ slug: string; addressId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug, addressId } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const customer = await requireCustomerAuth(request);
    const parsedId = idSchema.parse(addressId);
    const body = await request.json();
    const input = customerAddressSchema.parse(body);
    const updated = await updateCustomerAddress(customer.customerAccountId, parsedId, input);
    const pinSet = store.dto.serviceablePincodes;
    return apiSuccess({
      ...updated,
      isServiceable: pinSet.length === 0 || pinSet.includes(updated.pincode),
    });
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/public/store/[slug]/addresses/[addressId]" });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ slug: string; addressId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug, addressId } = await context.params;
    const store = await resolvePublicStoreBySlug(slug);
    if (!store) {
      throw notFoundError("Online storefront not found or unavailable");
    }

    const customer = await requireCustomerAuth(request);
    const parsedId = idSchema.parse(addressId);
    const res = await deleteCustomerAddress(customer.customerAccountId, parsedId);
    return apiSuccess(res);
  } catch (err) {
    return handleApiError(err, { route: "DELETE /api/public/store/[slug]/addresses/[addressId]" });
  }
}
