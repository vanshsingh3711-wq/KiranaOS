import { NextRequest } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  getCustomerContextFromToken,
} from "@/modules/online-store/customer-auth.service";
import {
  checkEventRateLimit,
  getOrCreateVisitorIdFromRequest,
  recordPublicStorefrontEvents,
  setAnonVisitorCookie,
  trackEventsPayloadSchema,
} from "@/modules/recommendations/event-tracker.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    assertSameOrigin(request);
    const { slug } = await context.params;
    const { rawVisitorId, isNew } = getOrCreateVisitorIdFromRequest(request);
    const { ipAddress } = getClientMeta(request);
    checkEventRateLimit(`${slug}:${rawVisitorId}:${ipAddress ?? "na"}`);

    const rawBody = await request.json();
    const payload = trackEventsPayloadSchema.parse(rawBody);
    const rawCustToken = request.cookies.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
    const customer = rawCustToken
      ? await getCustomerContextFromToken(rawCustToken).catch(() => null)
      : null;

    const result = await recordPublicStorefrontEvents({
      slug,
      payload,
      customerAccountId: customer?.customerAccountId ?? null,
      anonVisitorId: rawVisitorId,
    });

    const response = apiSuccess(result, { status: 202 });
    if (isNew) {
      setAnonVisitorCookie(response, rawVisitorId);
    }
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/events" });
  }
}
