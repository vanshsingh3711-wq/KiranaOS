import { getBootstrapStatus } from "@/modules/auth/service";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const status = await getBootstrapStatus();
    return apiSuccess(status);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/bootstrap/status" });
  }
}
