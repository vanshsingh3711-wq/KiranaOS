import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  extractAndMatchPurchaseInvoice,
  extractInvoiceRequestSchema,
} from "@/modules/purchases/invoice-ocr.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requirePermission("purchase:write", request);
    const body = await request.json();
    const input = extractInvoiceRequestSchema.parse(body);

    const draft = await extractAndMatchPurchaseInvoice(auth.storeId, input);
    return apiSuccess(draft);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/purchases/extract-invoice" });
  }
}
