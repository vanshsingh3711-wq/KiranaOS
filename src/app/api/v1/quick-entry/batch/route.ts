import { NextRequest } from "next/server";
import { requireAuth } from "@/modules/auth/session";
import {
  executeQuickEntryBatch,
  quickBatchRequestSchema,
} from "@/modules/quick-entry/quick-entry.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { resolveRequestBaseUrl } from "@/shared/api/request-url";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const body = await request.json();
    const input = quickBatchRequestSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const summary = await executeQuickEntryBatch({
      auth,
      ipAddress,
      baseUrl: resolveRequestBaseUrl(request),
      operations: input.operations,
    });

    return apiSuccess(summary);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/quick-entry/batch" });
  }
}
