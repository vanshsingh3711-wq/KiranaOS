import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/modules/auth/session";
import { updateSupplierSchema } from "@/modules/suppliers/supplier.schema";
import { getSupplierById, updateSupplier } from "@/modules/suppliers/supplier.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid supplier ID");

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requirePermission("supplier:read_write", request);
    const { id } = await context.params;
    const supplierId = idSchema.parse(id);

    const supplier = await getSupplierById(auth.storeId, supplierId);
    return apiSuccess(supplier);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/suppliers/[id]" });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("supplier:read_write", request);
    const { id } = await context.params;
    const supplierId = idSchema.parse(id);
    const body = await request.json();
    const input = updateSupplierSchema.parse(body);

    const updated = await updateSupplier({
      storeId: auth.storeId,
      supplierId,
      input,
    });
    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "PATCH /api/v1/suppliers/[id]" });
  }
}
