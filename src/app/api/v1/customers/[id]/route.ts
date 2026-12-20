import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { getCustomerById } from "@/modules/customers/customer.queries";
import { updateCustomerSchema } from "@/modules/customers/customer.schema";
import { updateCustomer } from "@/modules/customers/customer.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid customer ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("customer:read_write", request);
    const { id } = await context.params;
    const customerId = idSchema.parse(id);

    const customer = await getCustomerById(auth.storeId, customerId);
    return apiSuccess(customer);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/customers/[id]" });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("customer:read_write", request);
    const { id } = await context.params;
    const customerId = idSchema.parse(id);
    const body = await request.json();
    const input = updateCustomerSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const updated = await updateCustomer({
      storeId: auth.storeId,
      customerId,
      actorUserId: auth.userId,
      input,
      ipAddress,
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/customers/[id]" });
  }
}
