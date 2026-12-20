import { describe, expect, it } from "vitest";
import { isValidBarcodeInput, normalizeScannedBarcode } from "@/lib/barcode-scanner";

describe("Barcode Scanner Utilities", () => {
  it("normalizes CR/LF/tabs from USB HID handheld barcode scanners", () => {
    expect(normalizeScannedBarcode("8901058851007\r\n")).toBe("8901058851007");
    expect(normalizeScannedBarcode("  \t 8901262010016 \n ")).toBe("8901262010016");
  });

  it("validates minimum/maximum barcode length bounds safely", () => {
    expect(isValidBarcodeInput("8901058851007")).toBe(true);
    expect(isValidBarcodeInput("12")).toBe(false);
    expect(isValidBarcodeInput("x".repeat(65))).toBe(false);
  });
});
