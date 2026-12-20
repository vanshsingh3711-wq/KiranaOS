import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import { lookupExternalBarcodeInfo } from "@/modules/catalog/barcode-lookup.service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requirePermission("product:read", request);
    const barcode = request.nextUrl.searchParams.get("barcode")?.trim() ?? "";
    const match = await lookupExternalBarcodeInfo(barcode);
    return apiSuccess({ found: Boolean(match), match });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/products/barcode-lookup" });
  }
}
