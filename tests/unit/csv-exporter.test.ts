import { describe, expect, it } from "vitest";
import {
  buildUtf8BomCsv,
  escapeCsvCell,
  safeCsvFilename,
} from "@/modules/reports/csv-exporter";

describe("Phase 9 CSV exporter & formula-injection hardening", () => {
  it("neutralizes dangerous spreadsheet formula prefixes (=, +, -, @, tab, CR)", () => {
    expect(escapeCsvCell("=CMD|'/C calc'!A0")).toBe(`"'=CMD|'/C calc'!A0"`);
    expect(escapeCsvCell("+SUM(A1:A5)")).toBe(`"'+SUM(A1:A5)"`);
    expect(escapeCsvCell("-100.00")).toBe(`"'-100.00"`);
    expect(escapeCsvCell("@IMPORTXML()")).toBe(`"'@IMPORTXML()"`);
    expect(escapeCsvCell("\t=1+1")).toBe(`"'\t=1+1"`);
    expect(escapeCsvCell("\r=1+1")).toBe(`"'\r=1+1"`);
    expect(escapeCsvCell(`Tata "Salt" 1kg`)).toBe(`"Tata ""Salt"" 1kg"`);
  });

  it("emits UTF-8 BOM, CRLF endings, and preserves ₹, Hindi, and Marathi text", () => {
    const csv = buildUtf8BomCsv(
      [
        { key: "name", label: "उत्पाद / वस्तू" },
        { key: "price", label: "मूल्य (₹)" },
        { key: "note", label: "Notes" },
      ],
      [
        { name: "तूर डाळ ₹150", price: "150.00", note: "=HYPERLINK(\"bad\")" },
        { name: "साखर, 1kg", price: null, note: "Normal line" },
      ],
    );

    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(`"उत्पाद / वस्तू","मूल्य (₹)","Notes"`);
    expect(lines[1]).toBe(`"तूर डाळ ₹150","150.00","'=HYPERLINK(""bad"")"`);
    expect(lines[2]).toBe(`"साखर, 1kg","","Normal line"`);
  });

  it("builds safe ASCII download filenames", () => {
    expect(safeCsvFilename("product-profitability", "2026-12-01", "2026-12-18")).toBe(
      "kiranaos-product-profitability_2026-12-01_to_2026-12-18.csv",
    );
    expect(safeCsvFilename("inventory-valuation")).toBe("kiranaos-inventory-valuation.csv");
  });
});
