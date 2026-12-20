import Decimal from "decimal.js";

/**
 * Decimal configuration for KiranaOS financial and inventory arithmetic.
 * Uses 28-digit internal precision and ROUND_HALF_UP matching Indian retail/GST billing.
 */
export const KiranaDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export type DecimalInput = Decimal.Value;

export function toDecimal(value: DecimalInput): Decimal {
  return new KiranaDecimal(value);
}

/** Round monetary totals/balances to 2 decimal places (paise). */
export function roundMoney(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Round unit cost / Moving WAC per base unit to 6 decimal places. */
export function roundCost(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
}

/** Round base stock quantities to 3 decimal places (supports g/kg/ml/L). */
export function roundQty(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
}

/** Round percentage values (GST rates, margins, discounts) to 2 decimal places. */
export function roundPct(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function sumMoney(values: ReadonlyArray<DecimalInput>): Decimal {
  let acc = new KiranaDecimal(0);
  for (const val of values) {
    acc = acc.plus(toDecimal(val));
  }
  return roundMoney(acc);
}

/**
 * Allocate a monetary amount proportionally across weights so that the sum
 * of rounded allocations equals roundMoney(totalAmount) to the exact paise.
 * Any rounding residual is absorbed by the item with the largest weight.
 */
export function allocateProportional(
  totalAmount: DecimalInput,
  weights: ReadonlyArray<DecimalInput>,
): Decimal[] {
  const target = roundMoney(totalAmount);
  if (weights.length === 0) {
    return [];
  }

  const decimalWeights = weights.map((w) => toDecimal(w));
  for (const w of decimalWeights) {
    if (w.isNegative()) {
      throw new Error("Allocation weights cannot be negative");
    }
  }

  const totalWeight = decimalWeights.reduce((acc, w) => acc.plus(w), new KiranaDecimal(0));
  if (totalWeight.isZero()) {
    if (!target.isZero()) {
      throw new Error("Cannot allocate non-zero amount across zero total weight");
    }
    return decimalWeights.map(() => new KiranaDecimal(0));
  }

  const allocations = decimalWeights.map((w) =>
    roundMoney(target.times(w).dividedBy(totalWeight)),
  );

  const allocatedSum = sumMoney(allocations);
  const residual = roundMoney(target.minus(allocatedSum));

  if (!residual.isZero()) {
    let largestIdx = 0;
    let largestWeight = decimalWeights[0] ?? new KiranaDecimal(0);
    for (let i = 1; i < decimalWeights.length; i += 1) {
      const current = decimalWeights[i];
      if (current && current.greaterThan(largestWeight)) {
        largestWeight = current;
        largestIdx = i;
      }
    }
    const existing = allocations[largestIdx] ?? new KiranaDecimal(0);
    allocations[largestIdx] = roundMoney(existing.plus(residual));
  }

  return allocations;
}

export function formatFixedMoney(value: DecimalInput): string {
  return roundMoney(value).toFixed(2);
}

export function formatFixedCost(value: DecimalInput): string {
  return roundCost(value).toFixed(6);
}

export function formatFixedQty(value: DecimalInput): string {
  return roundQty(value).toFixed(3);
}
