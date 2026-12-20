import type { GstRegistrationType, SalePaymentMethod, TaxMode } from "@prisma/client";
import type Decimal from "decimal.js";
import {
  allocateProportional,
  formatFixedMoney,
  KiranaDecimal,
  roundMoney,
  roundPct,
  roundQty,
  sumMoney,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import { validationError } from "@/shared/errors/domain-error";
import { convertToBaseQty, roundConversionFactor } from "@/modules/catalog/units";

export interface PosPricingLineInput {
  unitQty: DecimalInput;
  conversionFactor: DecimalInput;
  unitPrice: DecimalInput;
  lineDiscountAmount: DecimalInput;
  taxMode: TaxMode;
  gstRate: DecimalInput;
}

export interface ComputedPosLine {
  unitQty: Decimal;
  conversionFactor: Decimal;
  baseQty: Decimal;
  unitPrice: Decimal;
  grossAmount: Decimal;
  lineDiscountAmount: Decimal;
  allocatedBillDiscount: Decimal;
  totalDiscountAmount: Decimal;
  taxMode: TaxMode;
  gstRate: Decimal;
  taxableAmount: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal;
}

export interface ComputedPosSaleTotals {
  lines: ComputedPosLine[];
  subtotalGross: Decimal;
  totalLineDiscount: Decimal;
  billDiscountAmount: Decimal;
  discountAmount: Decimal;
  taxableAmount: Decimal;
  taxAmount: Decimal;
  roundOffAmount: Decimal;
  grandTotal: Decimal;
  effectiveDiscountPct: Decimal;
}

/**
 * Pure, decimal-safe POS calculation engine:
 * - Resolves base quantities and gross amounts.
 * - Validates line and bill discounts and distributes bill discount proportionally to the exact paise.
 * - Splits INCLUSIVE GST or adds EXCLUSIVE GST only when Store.gstRegistrationType === "REGULAR".
 * - Preserves SUM(taxable) + SUM(tax) + roundOff === grandTotal with zero paise drift.
 */
export function computePosSaleTotals(params: {
  gstRegistrationType: GstRegistrationType;
  billDiscountAmount: DecimalInput;
  applyRoundOff?: boolean;
  lines: ReadonlyArray<PosPricingLineInput>;
}): ComputedPosSaleTotals {
  if (params.lines.length === 0) {
    throw validationError("At least one sale item is required");
  }

  const interim = params.lines.map((line, index) => {
    const unitQty = roundQty(line.unitQty);
    if (!unitQty.greaterThan(0)) {
      throw validationError(`Item ${index + 1} quantity must be greater than zero`);
    }

    const conversionFactor = roundConversionFactor(line.conversionFactor);
    const baseQty = convertToBaseQty(unitQty, conversionFactor);
    const unitPrice = roundMoney(line.unitPrice);
    if (unitPrice.isNegative()) {
      throw validationError(`Item ${index + 1} unit price cannot be negative`);
    }

    const grossAmount = roundMoney(unitQty.times(unitPrice));
    const lineDiscountAmount = roundMoney(line.lineDiscountAmount);
    if (lineDiscountAmount.isNegative() || lineDiscountAmount.greaterThan(grossAmount)) {
      throw validationError(
        `Item ${index + 1} discount (₹${formatFixedMoney(lineDiscountAmount)}) exceeds line gross (₹${formatFixedMoney(grossAmount)})`,
      );
    }

    const netBeforeBillDiscount = roundMoney(grossAmount.minus(lineDiscountAmount));

    return {
      unitQty,
      conversionFactor,
      baseQty,
      unitPrice,
      grossAmount,
      lineDiscountAmount,
      netBeforeBillDiscount,
      taxMode: line.taxMode,
      gstRate: roundPct(line.gstRate),
    };
  });

  const billDiscount = roundMoney(params.billDiscountAmount);
  const sumNetBeforeBill = sumMoney(interim.map((l) => l.netBeforeBillDiscount));

  if (billDiscount.isNegative() || billDiscount.greaterThan(sumNetBeforeBill)) {
    throw validationError(
      `Bill discount (₹${formatFixedMoney(billDiscount)}) cannot exceed net subtotal (₹${formatFixedMoney(sumNetBeforeBill)})`,
    );
  }

  const billAllocations = allocateProportional(
    billDiscount,
    interim.map((l) => l.netBeforeBillDiscount),
  );

  const isRegularGst = params.gstRegistrationType === "REGULAR";

  const computedLines: ComputedPosLine[] = interim.map((line, idx) => {
    const allocatedBillDiscount = billAllocations[idx] ?? roundMoney(0);
    const totalDiscountAmount = roundMoney(line.lineDiscountAmount.plus(allocatedBillDiscount));
    const netAfterAllDiscount = roundMoney(
      line.netBeforeBillDiscount.minus(allocatedBillDiscount),
    );

    let taxableAmount: Decimal;
    let taxAmount: Decimal;
    let lineTotal: Decimal;

    if (!isRegularGst || !line.gstRate.greaterThan(0)) {
      taxableAmount = netAfterAllDiscount;
      taxAmount = roundMoney(0);
      lineTotal = netAfterAllDiscount;
    } else if (line.taxMode === "INCLUSIVE") {
      const divisor = toDecimal(1).plus(line.gstRate.dividedBy(100));
      taxableAmount = roundMoney(netAfterAllDiscount.dividedBy(divisor));
      taxAmount = roundMoney(netAfterAllDiscount.minus(taxableAmount));
      lineTotal = netAfterAllDiscount;
    } else {
      taxableAmount = netAfterAllDiscount;
      taxAmount = roundMoney(taxableAmount.times(line.gstRate).dividedBy(100));
      lineTotal = roundMoney(taxableAmount.plus(taxAmount));
    }

    return {
      unitQty: line.unitQty,
      conversionFactor: line.conversionFactor,
      baseQty: line.baseQty,
      unitPrice: line.unitPrice,
      grossAmount: line.grossAmount,
      lineDiscountAmount: line.lineDiscountAmount,
      allocatedBillDiscount,
      totalDiscountAmount,
      taxMode: line.taxMode,
      gstRate: line.gstRate,
      taxableAmount,
      taxAmount,
      lineTotal,
    };
  });

  const subtotalGross = sumMoney(computedLines.map((l) => l.grossAmount));
  const totalLineDiscount = sumMoney(computedLines.map((l) => l.lineDiscountAmount));
  const discountAmount = roundMoney(totalLineDiscount.plus(billDiscount));
  const taxableAmount = sumMoney(computedLines.map((l) => l.taxableAmount));
  const taxAmount = sumMoney(computedLines.map((l) => l.taxAmount));
  const preRoundGrandTotal = roundMoney(taxableAmount.plus(taxAmount));

  const roundOffAmount = params.applyRoundOff
    ? roundMoney(
        preRoundGrandTotal.toDecimalPlaces(0, KiranaDecimal.ROUND_HALF_UP).minus(preRoundGrandTotal),
      )
    : roundMoney(0);

  const grandTotal = roundMoney(preRoundGrandTotal.plus(roundOffAmount));
  const effectiveDiscountPct = subtotalGross.greaterThan(0)
    ? roundPct(discountAmount.dividedBy(subtotalGross).times(100))
    : roundPct(0);

  return {
    lines: computedLines,
    subtotalGross,
    totalLineDiscount,
    billDiscountAmount: billDiscount,
    discountAmount,
    taxableAmount,
    taxAmount,
    roundOffAmount,
    grandTotal,
    effectiveDiscountPct,
  };
}

export interface TenderSplitLine {
  paymentMethod: SalePaymentMethod;
  amount: DecimalInput;
  referenceNumber?: string | null;
}

export function validateSaleTenderSplit(params: {
  grandTotal: DecimalInput;
  payments: ReadonlyArray<TenderSplitLine>;
  creditAmount: DecimalInput;
}): {
  paidAmount: Decimal;
  creditAmount: Decimal;
  normalizedPayments: Array<{
    paymentMethod: SalePaymentMethod;
    amount: Decimal;
    referenceNumber: string | null;
  }>;
} {
  const target = roundMoney(params.grandTotal);
  const credit = roundMoney(params.creditAmount);

  if (credit.isNegative()) {
    throw validationError("Credit (Udhaar) amount cannot be negative");
  }

  const normalizedPayments = params.payments.map((p, idx) => {
    const amt = roundMoney(p.amount);
    if (!amt.greaterThan(0)) {
      throw validationError(`Payment row ${idx + 1} amount must be greater than zero`);
    }
    return {
      paymentMethod: p.paymentMethod,
      amount: amt,
      referenceNumber: p.referenceNumber?.trim() || null,
    };
  });

  const paidAmount = sumMoney(normalizedPayments.map((p) => p.amount));
  const tenderedTotal = roundMoney(paidAmount.plus(credit));

  if (!tenderedTotal.equals(target)) {
    throw validationError(
      `Payment + Udhaar total (₹${formatFixedMoney(tenderedTotal)}) must equal bill Grand Total (₹${formatFixedMoney(target)})`,
    );
  }

  return {
    paidAmount,
    creditAmount: credit,
    normalizedPayments,
  };
}
