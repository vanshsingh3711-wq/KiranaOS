/**
 * Neutralizes CSV spreadsheet formula prefixes (=, +, -, @, tab, CR)
 * and safely wraps cell contents per RFC 4180.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export interface CsvColumnDef {
  key: string;
  label: string;
}

/**
 * Generates an Excel/LibreOffice-friendly UTF-8 BOM CSV document with CRLF endings,
 * safe for INR symbols (₹), Hindi, Marathi, and formula-injection hardened.
 */
export function buildUtf8BomCsv(
  columns: ReadonlyArray<CsvColumnDef>,
  rows: ReadonlyArray<Record<string, unknown>>,
): string {
  const headerLine = columns.map((c) => escapeCsvCell(c.label)).join(",");
  const dataLines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(row[c.key] ?? "")).join(","),
  );
  return `\uFEFF${[headerLine, ...dataLines].join("\r\n")}`;
}

export function safeCsvFilename(reportType: string, fromDate?: string, toDate?: string): string {
  const cleanType = reportType.replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
  const rangePart = fromDate && toDate ? `_${fromDate}_to_${toDate}` : "";
  return `kiranaos-${cleanType}${rangePart}.csv`;
}
