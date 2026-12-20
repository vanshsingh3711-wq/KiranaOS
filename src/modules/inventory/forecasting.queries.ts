import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedQty, roundQty } from "@/shared/decimal/money";

export const forecastQuerySchema = z.object({
  horizonDays: z.coerce.number().int().min(7).max(60).optional().default(14),
  seasonalBoostPct: z.coerce.number().min(-50).max(200).optional().default(0),
});

export interface WeekdaySeasonalityPoint {
  dayIndex: number; // 0 = Sun .. 6 = Sat
  dayLabel: string;
  multiplier: number; // e.g. 1.24 = +24% vs daily mean
  avgUnitsPerDay: string;
}

export interface ProductDemandForecastRow {
  productId: string;
  name: string;
  sku: string;
  baseUnitSymbol: string;
  onHandBaseQty: string;
  avgDailyBaseQty: string;
  projectedHorizonDemand: string;
  daysUntilStockout: number | null;
  projectedShortfall: string;
  riskLevel: "CRITICAL" | "WATCH" | "HEALTHY";
}

export interface SeasonalDemandForecastReport {
  horizonDays: number;
  seasonalBoostPct: number;
  lookbackDays: number;
  weekdaySeasonality: WeekdaySeasonalityPoint[];
  forecasts: ProductDemandForecastRow[];
}

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function getStoreWeekday(date: Date, timeZone: string): number {
  const dayStr = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone,
  }).format(date);
  const idx = DAY_LABELS.findIndex((d) => dayStr.startsWith(d));
  return idx >= 0 ? idx : date.getUTCDay();
}

export async function getSeasonalDemandForecast(
  storeId: string,
  options?: { horizonDays?: number; seasonalBoostPct?: number },
): Promise<SeasonalDemandForecastReport> {
  const horizonDays = options?.horizonDays ?? 14;
  const seasonalBoostPct = options?.seasonalBoostPct ?? 0;
  const lookbackDays = 60;

  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { timezone: true },
  });

  const now = new Date();
  const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);

  const products = await prisma.product.findMany({
    where: { storeId, isActive: true },
    orderBy: [{ name: "asc" }],
    select: {
      id: true,
      name: true,
      sku: true,
      baseUnit: { select: { symbol: true } },
      inventoryBalance: { select: { onHandQty: true } },
    },
  });

  const saleItems = await prisma.saleItem.findMany({
    where: {
      sale: {
        storeId,
        status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
        saleDate: { gte: since },
      },
    },
    select: {
      productId: true,
      baseQty: true,
      returnedBaseQty: true,
      sale: { select: { saleDate: true } },
    },
  });

  const weekdayTotals = new Array<number>(7).fill(0);
  const productTotals = new Map<string, number>();
  let totalAllSold = 0;

  for (const row of saleItems) {
    const netQty = Number(row.baseQty) - Number(row.returnedBaseQty);
    if (netQty <= 0) continue;
    const wd = getStoreWeekday(row.sale.saleDate, store.timezone);
    weekdayTotals[wd] = (weekdayTotals[wd] ?? 0) + netQty;
    productTotals.set(row.productId, (productTotals.get(row.productId) ?? 0) + netQty);
    totalAllSold += netQty;
  }

  const weeksObserved = lookbackDays / 7;
  const meanDailyOverall = totalAllSold / lookbackDays;

  const weekdaySeasonality: WeekdaySeasonalityPoint[] = DAY_LABELS.map((dayLabel, dayIndex) => {
    const avgOnDay = weekdayTotals[dayIndex]! / weeksObserved;
    const multiplier =
      meanDailyOverall > 0 ? Number((avgOnDay / meanDailyOverall).toFixed(2)) : 1;
    return {
      dayIndex,
      dayLabel,
      multiplier: multiplier > 0 ? multiplier : 0.25,
      avgUnitsPerDay: avgOnDay.toFixed(2),
    };
  });

  // Calculate cumulative seasonal factor across next horizonDays calendar days
  let cumulativeHorizonFactor = 0;
  for (let d = 1; d <= horizonDays; d++) {
    const futureDate = new Date(now.getTime() + d * 24 * 60 * 60 * 1000);
    const wd = getStoreWeekday(futureDate, store.timezone);
    cumulativeHorizonFactor += weekdaySeasonality[wd]!.multiplier;
  }
  const boostFactor = 1 + seasonalBoostPct / 100;

  const forecasts: ProductDemandForecastRow[] = products
    .map((p) => {
      const sold = productTotals.get(p.id) ?? 0;
      const avgDaily = sold / lookbackDays;
      const onHand = Number(p.inventoryBalance?.onHandQty ?? 0);
      const projectedHorizon = avgDaily * cumulativeHorizonFactor * boostFactor;
      const dailyForecast = projectedHorizon / horizonDays;
      const shortfall = Math.max(0, projectedHorizon - onHand);
      const daysUntilStockout =
        dailyForecast > 0 ? Math.max(0, Math.floor(onHand / dailyForecast)) : null;

      let riskLevel: ProductDemandForecastRow["riskLevel"] = "HEALTHY";
      if (shortfall > 0 && (daysUntilStockout ?? 99) <= 7) {
        riskLevel = "CRITICAL";
      } else if (shortfall > 0) {
        riskLevel = "WATCH";
      }

      return {
        productId: p.id,
        name: p.name,
        sku: p.sku,
        baseUnitSymbol: p.baseUnit.symbol,
        onHandBaseQty: formatFixedQty(roundQty(onHand)),
        avgDailyBaseQty: avgDaily.toFixed(2),
        projectedHorizonDemand: formatFixedQty(roundQty(projectedHorizon)),
        daysUntilStockout,
        projectedShortfall: formatFixedQty(roundQty(shortfall)),
        riskLevel,
      };
    })
    .filter((f) => Number(f.avgDailyBaseQty) > 0 || Number(f.onHandBaseQty) <= 0)
    .sort((a, b) => Number(b.projectedShortfall) - Number(a.projectedShortfall))
    .slice(0, 50);

  return {
    horizonDays,
    seasonalBoostPct,
    lookbackDays,
    weekdaySeasonality,
    forecasts,
  };
}
