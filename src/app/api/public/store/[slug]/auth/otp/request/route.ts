import { NextRequest } from "next/server";
import {
  requestCustomerOtp,
  requestOtpSchema,
} from "@/modules/online-store/customer-auth.service";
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
    const body = await request.json();
    const input = requestOtpSchema.parse(body);
    const { ipAddress } = getClientMeta(request);

    const result = await requestCustomerOtp({
      slug,
      rawPhone: input.phone,
      ipAddress,
    });

    return apiSuccess(result);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/store/[slug]/auth/otp/request" });
  }
}
