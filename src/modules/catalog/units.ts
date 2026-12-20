import type Decimal from "decimal.js";
import { roundMoney, roundQty, toDecimal, type DecimalInput } from "@/shared/decimal/money";
import { businessRuleError, validationError } from "@/shared/errors/domain-error";

export type MeasurementDomain = "COUNT" | "MASS" | "VOLUME" | "OTHER";

export function inferUnitMeasurementDomain(
  codeOrSymbol: string,
  explicitType?: MeasurementDomain | null,
): MeasurementDomain {
  if (explicitType && explicitType !== "OTHER") {
    return explicitType;
  }
  const s = codeOrSymbol.trim().toLowerCase();
  if (s === "kg" || s === "g" || s === "gm" || s === "gms") return "MASS";
  if (s === "l" || s === "ltr" || s === "ml") return "VOLUME";
  if (s === "pcs" || s === "pc" || s === "pkt" || s === "box" || s === "ctn" || s === "dz") {
    return "COUNT";
  }
  return "OTHER";
}

export function assertCompatibleUnitDomainConversion(params: {
  units: ReadonlyArray<{ id: string; code: string; symbol: string; measurementType?: MeasurementDomain }>;
  allowMixedDomainConversion?: boolean;
}): void {
  if (params.allowMixedDomainConversion) {
    return;
  }
  const domains = new Set(
    params.units.map((u) => inferUnitMeasurementDomain(u.code || u.symbol, u.measurementType)),
  );
  if (domains.has("MASS") && domains.has("VOLUME")) {
    throw businessRuleError(
      "VALIDATION_ERROR",
      "Cannot mix mass (kg/g) and volume (L/ml) units on a product without enabling explicit cross-unit conversion.",
    );
  }
}

export function roundConversionFactor(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(6);
}

export function convertToBaseQty(unitQty: DecimalInput, factorToBase: DecimalInput): Decimal {
  const qty = toDecimal(unitQty);
  const factor = toDecimal(factorToBase);
  if (qty.isNegative()) {
    throw validationError("Quantity cannot be negative");
  }
  if (!factor.greaterThan(0)) {
    throw validationError("Unit conversion factor must be greater than zero");
  }
  return roundQty(qty.times(factor));
}

export function convertFromBaseQty(baseQty: DecimalInput, factorToBase: DecimalInput): Decimal {
  const qty = toDecimal(baseQty);
  const factor = toDecimal(factorToBase);
  if (qty.isNegative()) {
    throw validationError("Base quantity cannot be negative");
  }
  if (!factor.greaterThan(0)) {
    throw validationError("Unit conversion factor must be greater than zero");
  }
  return roundQty(qty.dividedBy(factor));
}

export function deriveEquivalentUnitPrice(
  defaultUnitPrice: DecimalInput,
  defaultSaleFactorToBase: DecimalInput,
  targetFactorToBase: DecimalInput,
): Decimal {
  const price = toDecimal(defaultUnitPrice);
  const defFactor = toDecimal(defaultSaleFactorToBase);
  const tgtFactor = toDecimal(targetFactorToBase);
  if (!defFactor.greaterThan(0) || !tgtFactor.greaterThan(0)) {
    throw validationError("Conversion factors must be greater than zero");
  }
  return roundMoney(price.dividedBy(defFactor).times(tgtFactor));
}

export interface AlternateUnitInput {
  unitId: string;
  factorToBase: number | string;
  unitBarcode?: string | null;
  unitMrp?: number | string | null;
  unitSellingPrice?: number | string | null;
}

export interface NormalizedProductUnitRow {
  unitId: string;
  factorToBase: Decimal;
  isBase: boolean;
  isDefaultPurchase: boolean;
  isDefaultSale: boolean;
  unitBarcode: string | null;
  unitMrp: Decimal | null;
  unitSellingPrice: Decimal | null;
}

export function buildValidatedProductUnits(params: {
  baseUnitId: string;
  defaultPurchaseUnitId: string;
  purchaseToBaseFactor: number | string;
  defaultSaleUnitId: string;
  saleToBaseFactor: number | string;
  primaryBarcode?: string | null;
  alternateUnits?: ReadonlyArray<AlternateUnitInput>;
}): NormalizedProductUnitRow[] {
  const purchaseFactor = roundConversionFactor(params.purchaseToBaseFactor);
  const saleFactor = roundConversionFactor(params.saleToBaseFactor);

  if (!purchaseFactor.greaterThan(0) || !saleFactor.greaterThan(0)) {
    throw validationError("Purchase and sale conversion factors must be greater than zero");
  }

  if (params.defaultPurchaseUnitId === params.baseUnitId && !purchaseFactor.equals(1)) {
    throw businessRuleError(
      "VALIDATION_ERROR",
      "When purchase unit equals base unit, purchaseToBaseFactor must be 1",
    );
  }

  if (params.defaultSaleUnitId === params.baseUnitId && !saleFactor.equals(1)) {
    throw businessRuleError(
      "VALIDATION_ERROR",
      "When sale unit equals base unit, saleToBaseFactor must be 1",
    );
  }

  if (
    params.defaultPurchaseUnitId === params.defaultSaleUnitId &&
    !purchaseFactor.equals(saleFactor)
  ) {
    throw businessRuleError(
      "VALIDATION_ERROR",
      "Purchase and sale conversion factors must match when they share the same unit",
    );
  }

  const rowsByUnitId = new Map<string, NormalizedProductUnitRow>();

  rowsByUnitId.set(params.baseUnitId, {
    unitId: params.baseUnitId,
    factorToBase: roundConversionFactor(1),
    isBase: true,
    isDefaultPurchase: params.defaultPurchaseUnitId === params.baseUnitId,
    isDefaultSale: params.defaultSaleUnitId === params.baseUnitId,
    unitBarcode: null,
    unitMrp: null,
    unitSellingPrice: null,
  });

  if (params.defaultPurchaseUnitId !== params.baseUnitId) {
    rowsByUnitId.set(params.defaultPurchaseUnitId, {
      unitId: params.defaultPurchaseUnitId,
      factorToBase: purchaseFactor,
      isBase: false,
      isDefaultPurchase: true,
      isDefaultSale: params.defaultSaleUnitId === params.defaultPurchaseUnitId,
      unitBarcode: null,
      unitMrp: null,
      unitSellingPrice: null,
    });
  }

  if (
    params.defaultSaleUnitId !== params.baseUnitId &&
    params.defaultSaleUnitId !== params.defaultPurchaseUnitId
  ) {
    rowsByUnitId.set(params.defaultSaleUnitId, {
      unitId: params.defaultSaleUnitId,
      factorToBase: saleFactor,
      isBase: false,
      isDefaultPurchase: false,
      isDefaultSale: true,
      unitBarcode: null,
      unitMrp: null,
      unitSellingPrice: null,
    });
  }

  const seenBarcodes = new Set<string>();
  if (params.primaryBarcode) {
    seenBarcodes.add(params.primaryBarcode);
  }

  for (const alt of params.alternateUnits ?? []) {
    const factor = roundConversionFactor(alt.factorToBase);
    if (!factor.greaterThan(0)) {
      throw validationError("Alternate unit factorToBase must be greater than zero");
    }
    if (rowsByUnitId.has(alt.unitId)) {
      throw validationError(
        `Alternate unit ${alt.unitId} duplicates an already configured product unit`,
      );
    }

    const barcode = alt.unitBarcode?.trim() || null;
    if (barcode) {
      if (seenBarcodes.has(barcode)) {
        throw validationError(`Duplicate barcode ${barcode} within product units`);
      }
      seenBarcodes.add(barcode);
    }

    rowsByUnitId.set(alt.unitId, {
      unitId: alt.unitId,
      factorToBase: factor,
      isBase: false,
      isDefaultPurchase: false,
      isDefaultSale: false,
      unitBarcode: barcode,
      unitMrp: alt.unitMrp !== undefined && alt.unitMrp !== null ? roundMoney(alt.unitMrp) : null,
      unitSellingPrice:
        alt.unitSellingPrice !== undefined && alt.unitSellingPrice !== null
          ? roundMoney(alt.unitSellingPrice)
          : null,
    });
  }

  return Array.from(rowsByUnitId.values());
}
