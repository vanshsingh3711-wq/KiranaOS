import { NextRequest } from "next/server";
import {
  getPassbookCookieName,
  getPublicPassbookByToken,
} from "@/modules/customers/passbook.service";
import { notFoundError } from "@/shared/errors/domain-error";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const unlockCookie = request.cookies.get(getPassbookCookieName(token))?.value;
    const data = await getPublicPassbookByToken(token, unlockCookie);
    if (!data) {
      throw notFoundError("Customer passbook link not found or disabled");
    }
    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/khata/[token]" });
  }
}
