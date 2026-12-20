import { parseProtocolWeightFrame } from "@/modules/pos/scale-adapter";

/**
 * RS-232 / USB-Serial Retail Weighing Scale Parser (Essae / Equinox / Eagle / Contech ASCII frames)
 * Converts scale readings safely into POS line item units (`kg` <-> `g`, `l` <-> `ml`).
 */

export interface WeightReading {
  weightKg: number;
  rawText: string;
  stable: boolean;
}

export function parseWeightFrame(rawFrame: string): WeightReading | null {
  const sample = parseProtocolWeightFrame(rawFrame, "AUTO");
  if (!sample || sample.grossKg <= 0 || sample.overload || sample.underZero) {
    return null;
  }
  return {
    weightKg: sample.grossKg,
    rawText: sample.rawText,
    stable: sample.stable,
  };
}

export function isWeightBasedUnitSymbol(symbol: string): boolean {
  const s = symbol.trim().toLowerCase();
  return s === "kg" || s === "g" || s === "gm" || s === "gms" || s === "l" || s === "ltr" || s === "ml";
}

export function convertScaleKgToUnitQty(weightKg: number, targetUnitSymbol: string): string {
  const s = targetUnitSymbol.trim().toLowerCase();
  if (s === "g" || s === "gm" || s === "gms" || s === "ml") {
    return String(Math.max(1, Math.round(weightKg * 1000)));
  }
  return weightKg.toFixed(3);
}
