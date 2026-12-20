import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { createStaffSchema } from "@/modules/staff/staff.schema";
import { createStaffMember, listStaffMembers } from "@/modules/staff/staff.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("staff:manage", request);
    const items = await listStaffMembers(auth.storeId, { tenantId: auth.tenantId });
    return apiSuccess({ items });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/staff" });
  }
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("staff:manage", request);
    const body = await request.json();
    const input = createStaffSchema.parse(body);
    const ipAddress =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      null;

    const created = await createStaffMember({
      storeId: auth.storeId,
      tenantId: auth.tenantId,
      actorUserId: auth.userId,
      input,
      ipAddress,
    });

    return apiSuccess(created, { status: 201 });
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/staff" });
  }
}
