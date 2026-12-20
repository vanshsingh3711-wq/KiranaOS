import type { GstRegistrationType } from "@prisma/client";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import type { QuickEntryProduct } from "@/modules/quick-entry/quick-entry.queries";
import { formatFixedMoney, roundMoney } from "@/shared/decimal/money";

export type RushPaymentMethod = "CASH" | "UPI" | "CARD";

export function computeUdhaarSplit(
  grandTotal: string | number,
  paidNowRaw: string,
): {
  ok: boolean;
  paidAmount: string;
  creditAmount: string;
  errorMessage?: string;
} {
  const total = roundMoney(grandTotal);
  const trimmed = paidNowRaw.trim();
  if (!trimmed) {
    return {
      ok: true,
      paidAmount: "0.00",
      creditAmount: formatFixedMoney(total),
    };
  }

  const parsedNum = Number(trimmed);
  if (!Number.isFinite(parsedNum) || parsedNum < 0) {
    return {
      ok: false,
      paidAmount: "0.00",
      creditAmount: formatFixedMoney(total),
      errorMessage: "Paid now amount must be a valid non-negative number.",
    };
  }

  const paid = roundMoney(parsedNum);
  if (paid.greaterThan(total)) {
    return {
      ok: false,
      paidAmount: formatFixedMoney(total),
      creditAmount: "0.00",
      errorMessage: `Paid now (₹${formatFixedMoney(paid)}) cannot exceed bill total ₹${formatFixedMoney(total)}. Use Collect Udhaar to settle older dues.`,
    };
  }

  const credit = total.minus(paid);
  return {
    ok: true,
    paidAmount: formatFixedMoney(paid),
    creditAmount: formatFixedMoney(credit),
  };
}

/**
 * Builds an exact decimal-safe `POST /api/v1/sales` payload for 1-Tap Instant Sale
 * using the product's active unit, server-fetched price, and selected qty multiplier.
 */
export function buildInstantOneTapSalePayload(params: {
  product: QuickEntryProduct;
  qtyMultiplier: number;
  paymentMethod: RushPaymentMethod;
  gstRegistrationType: GstRegistrationType;
  customerId?: string | null;
}): {
  grandTotal: string;
  taxAmount: string;
  unitId: string;
  unitSymbol: string;
  unitPrice: string;
  payload: Record<string, unknown>;
} {
  const { product, qtyMultiplier, paymentMethod, gstRegistrationType, customerId } = params;
  const qty = Math.max(1, Math.min(100, Math.floor(qtyMultiplier)));
  const unitInfo =
    product.units.find((u) => u.unitId === product.defaultSaleUnitId) ?? product.units[0];
  if (!unitInfo) {
    throw new Error(`No sale unit configured for ${product.name}`);
  }

  const unitPrice = unitInfo.unitSellingPrice ?? product.sellingPrice;
  const computed = computePosSaleTotals({
    gstRegistrationType,
    billDiscountAmount: "0.00",
    applyRoundOff: false,
    lines: [
      {
        unitQty: qty,
        conversionFactor: unitInfo.factorToBase,
        unitPrice,
        lineDiscountAmount: "0.00",
        taxMode: product.taxMode,
        gstRate: product.gstRate,
      },
    ],
  });

  const grandTotal = formatFixedMoney(computed.grandTotal);
  const taxAmount = formatFixedMoney(computed.taxAmount);

  return {
    grandTotal,
    taxAmount,
    unitId: unitInfo.unitId,
    unitSymbol: unitInfo.symbol,
    unitPrice,
    payload: {
      action: "COMPLETE",
      customerId: customerId || null,
      overrideCreditLimit: false,
      billDiscountAmount: "0.00",
      applyRoundOff: false,
      notes: `Quick Rush 1-Tap (${paymentMethod})`,
      items: [
        {
          productId: product.id,
          unitId: unitInfo.unitId,
          unitQty: String(qty),
          unitPrice,
          lineDiscountAmount: "0.00",
        },
      ],
      payments: [
        {
          paymentMethod,
          amount: grandTotal,
          referenceNumber: null,
        },
      ],
      creditAmount: "0.00",
    },
  };
}

/**
 * Evaluates whether a keydown event outside form inputs should feed the USB/Bluetooth
 * keyboard-wedge barcode buffer. Fast sequential printable keys (< 80ms gap) accumulate;
 * Enter with >= 4 characters flushes a scanned barcode.
 */
export function advanceWedgeScannerBuffer(params: {
  currentBuffer: string;
  lastKeyTimeMs: number;
  nowMs: number;
  key: string;
  hasModifier: boolean;
}): { nextBuffer: string; nextTimeMs: number; scannedCode: string | null } {
  const { currentBuffer, lastKeyTimeMs, nowMs, key, hasModifier } = params;
  if (hasModifier) {
    return { nextBuffer: "", nextTimeMs: 0, scannedCode: null };
  }

  const gapMs = lastKeyTimeMs > 0 ? nowMs - lastKeyTimeMs : 0;

  if (key === "Enter") {
    const trimmed = currentBuffer.trim();
    if (trimmed.length >= 4 && gapMs <= 120) {
      return { nextBuffer: "", nextTimeMs: 0, scannedCode: trimmed };
    }
    return { nextBuffer: "", nextTimeMs: 0, scannedCode: null };
  }

  if (key.length === 1 && /^[a-zA-Z0-9\-_.]$/.test(key)) {
    const nextBuffer = gapMs > 85 ? key : `${currentBuffer}${key}`;
    return { nextBuffer, nextTimeMs: nowMs, scannedCode: null };
  }

  return { nextBuffer: "", nextTimeMs: 0, scannedCode: null };
}
