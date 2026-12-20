import { NextRequest } from "next/server";
import { requirePermission } from "@/modules/auth/session";
import {
  forecastQuerySchema,
  getSeasonalDemandForecast,
} from "@/modules/inventory/forecasting.queries";
import { apiSuccess, handleApiError } from "@/shared/api/response";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission("product:read", request);
    const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = forecastQuerySchema.parse(raw);

    const forecast = await getSeasonalDemandForecast(auth.storeId, {
      horizonDays: query.horizonDays,
      seasonalBoostPct: query.seasonalBoostPct,
    });

    return apiSuccess(forecast);
  } catch (err) {
    return handleApiError(err, { route: "GET /api/v1/inventory/forecast" });
  }
}
