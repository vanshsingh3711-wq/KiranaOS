import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { updateStaffSchema } from "@/modules/staff/staff.schema";
import { updateStaffMember } from "@/modules/staff/staff.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("staff:manage", request);
    const { id } = await context.params;
    const staffUserId = z.string().uuid("Invalid staff user ID").parse(id);
    const body = await request.json();
    const input = updateStaffSchema.parse(body);
    const ipAddress =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const updated = await updateStaffMember({
      storeId: auth.storeId,
      tenantId: auth.tenantId,
      staffUserId,
      actorUserId: auth.userId,
      input,
      ipAddress,
    });

    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/staff/[id]" });
  }
}
