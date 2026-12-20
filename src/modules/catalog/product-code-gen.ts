/**
 * Browser- and Node-safe generators for internal store SKUs and GS1 in-store
 * EAN-13 barcodes (prefix 200, valid modulo-10 check digit).
 */

function randomDigits(count: number): string {
  const bytes = new Uint8Array(count);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < count; i++) {
    out += String(bytes[i]! % 10);
  }
  return out;
}

function randomAlphaNum(count: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(count);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < count; i++) {
    out += alphabet[bytes[i]! % alphabet.length];
  }
  return out;
}

/**
 * Computes the standard GS1 EAN-13 modulo-10 check digit for a 12-digit numeric string.
 */
export function computeEan13CheckDigit(digits12: string): string {
  if (!/^\d{12}$/.test(digits12)) {
    throw new Error("EAN-13 base must be exactly 12 digits");
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits12[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Generates a valid 13-digit GS1 restricted-circulation in-store barcode (`200XXXXXXXXXC`).
 */
export function generateInternalBarcode(): string {
  const base12 = `200${randomDigits(9)}`;
  return `${base12}${computeEan13CheckDigit(base12)}`;
}

/**
 * Generates a compact, readable SKU derived from the product name (e.g. `TOOR-DAL-7K4M`).
 */
export function generateProductSku(productName?: string | null): string {
  const tokens = (productName ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0)
    .slice(0, 2);

  const prefix = tokens.length > 0 ? tokens.join("-").slice(0, 14) : "ITEM";
  return `${prefix}-${randomAlphaNum(4)}`;
}
