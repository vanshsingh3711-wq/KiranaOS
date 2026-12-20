import { NextRequest } from "next/server";
import { setSessionCookie } from "@/modules/auth/session";
import {
  checkOnboardingRateLimit,
  onboardTenant,
  onboardTenantSchema,
} from "@/modules/onboarding/onboarding.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const meta = getClientMeta(request);
    checkOnboardingRateLimit(meta.ipAddress);

    const body = await request.json();
    const input = onboardTenantSchema.parse(body);

    const result = await onboardTenant(input, meta);
    const response = apiSuccess(
      {
        user: result.user,
        tenant: result.tenant,
        store: result.store,
        entitlements: result.entitlements,
      },
      { status: 201 },
    );
    setSessionCookie(response, result.rawToken, result.expiresAt);
    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/onboarding/tenant" });
  }
}
