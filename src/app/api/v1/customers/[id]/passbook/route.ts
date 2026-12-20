import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { updateCustomerPassbookSettings } from "@/modules/customers/passbook.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid customer ID");
const actionSchema = z.object({
  action: z.enum(["REGENERATE", "ENABLE", "DISABLE"]),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("customer:read_write", request);
    const { id } = await context.params;
    const customerId = idSchema.parse(id);
    const body = await request.json();
    const { action } = actionSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const updated = await updateCustomerPassbookSettings({
      storeId: auth.storeId,
      customerId,
      actorUserId: auth.userId,
      action,
      ipAddress,
    });

    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/customers/[id]/passbook" });
  }
}
