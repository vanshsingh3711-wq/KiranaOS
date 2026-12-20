import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyPassbookPhoneLast4 } from "@/modules/customers/passbook.service";
import { assertSameOrigin } from "@/shared/api/csrf";
import { handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  last4: z.string().trim().min(4).max(10),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    assertSameOrigin(request);
    const { token } = await context.params;
    const body = await request.json();
    const { last4 } = verifySchema.parse(body);

    const result = await verifyPassbookPhoneLast4(token, last4);
    const response = NextResponse.json(
      { ok: true, data: { verified: true } },
      { status: 200 },
    );

    if (result.cookieValue) {
      const isSecure =
        process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE === "true";
      response.cookies.set(result.cookieName, result.cookieValue, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 30, // 30 days
        secure: isSecure,
      });
    }

    return response;
  } catch (err) {
    return handleApiError(err, { route: "POST /api/public/khata/[token]/verify" });
  }
}
