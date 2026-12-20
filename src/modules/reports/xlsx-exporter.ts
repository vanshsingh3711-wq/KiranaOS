import ExcelJS from "exceljs";
import type { ReportResult } from "@/modules/reports/reports.queries";

function sanitizeExcelText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function safeXlsxFilename(reportType: string, fromDate?: string, toDate?: string): string {
  const cleanType = reportType.replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
  const rangePart = fromDate && toDate ? `_${fromDate}_to_${toDate}` : "";
  return `kiranaos-${cleanType}${rangePart}.xlsx`;
}

/**
 * Generates a native multi-sheet Excel (.xlsx) workbook with Summary,
 * typed numeric Report Data, and Export Metadata sheets.
 */
export async function buildMultiSheetReportXlsx(result: ReportResult): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "KiranaOS";
  workbook.created = new Date();

  const headerFill: ExcelJS.Fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF172B4D" }, // Midnight Blue (30%)
  };
  const accentFill: ExcelJS.Fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE6FAF7" }, // Soft Electric Teal tint
  };
  const headerFont: Partial<ExcelJS.Font> = {
    bold: true,
    color: { argb: "FFFFFFFF" },
    size: 11,
  };

  // Sheet 1: Summary
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { key: "field", width: 34 },
    { key: "value", width: 42 },
  ];

  const titleRow = summarySheet.addRow([result.title, "KiranaOS Business Report"]);
  titleRow.font = { bold: true, size: 14, color: { argb: "FF172B4D" } };
  summarySheet.addRow(["Description", result.description]);
  summarySheet.addRow([
    "Period",
    result.supportsDateRange
      ? `${result.period.fromDate} to ${result.period.toDate}`
      : `As of ${result.period.toDate}`,
  ]);
  summarySheet.addRow(["Generated At", new Date().toISOString()]);
  summarySheet.addRow(["Total Rows Exported", result.rows.length]);
  summarySheet.addRow([]);

  if (result.summary.length > 0) {
    const kpiHeader = summarySheet.addRow(["Key Metric", "Value"]);
    kpiHeader.eachCell((cell) => {
      cell.fill = headerFill;
      cell.font = headerFont;
    });
    for (const item of result.summary) {
      const numeric = Number(item.value);
      const isMoney = item.format === "money" && Number.isFinite(numeric);
      const row = summarySheet.addRow([
        sanitizeExcelText(item.label),
        isMoney ? numeric : sanitizeExcelText(item.value),
      ]);
      row.getCell(1).fill = accentFill;
      if (isMoney) {
        row.getCell(2).numFmt = "₹#,##0.00";
      }
    }
  }

  // Sheet 2: Report Data
  const dataSheet = workbook.addWorksheet("Report Data", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  dataSheet.columns = result.columns.map((col) => ({
    header: col.label,
    key: col.key,
    width: Math.max(14, Math.min(38, col.label.length + 6)),
    style: {
      alignment: { horizontal: col.align === "right" ? "right" : "left" },
    },
  }));

  const dataHeaderRow = dataSheet.getRow(1);
  dataHeaderRow.eachCell((cell) => {
    cell.fill = headerFill;
    cell.font = headerFont;
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });
  dataHeaderRow.height = 24;

  for (const rowObj of result.rows) {
    const formattedValues = result.columns.map((col) => {
      const raw = rowObj[col.key];
      if (raw === null || raw === undefined || raw === "") {
        return "";
      }
      if ((col.format === "money" || col.format === "qty") && typeof raw !== "boolean") {
        const num = Number(raw);
        if (Number.isFinite(num)) {
          return num;
        }
      }
      return typeof raw === "string" ? sanitizeExcelText(raw) : raw;
    });

    const addedRow = dataSheet.addRow(formattedValues);
    result.columns.forEach((col, idx) => {
      const cell = addedRow.getCell(idx + 1);
      if (col.format === "money" && typeof cell.value === "number") {
        cell.numFmt = "#,##0.00";
      } else if (col.format === "qty" && typeof cell.value === "number") {
        cell.numFmt = "#,##0.###";
      }
      const valLen = String(cell.value ?? "").length + 3;
      const currentWidth = dataSheet.getColumn(idx + 1).width ?? 14;
      if (valLen > currentWidth && valLen <= 44) {
        dataSheet.getColumn(idx + 1).width = valLen;
      }
    });
  }

  // Sheet 3: Metadata
  const metaSheet = workbook.addWorksheet("Metadata");
  metaSheet.columns = [
    { key: "k", width: 28 },
    { key: "v", width: 52 },
  ];
  const metaHdr = metaSheet.addRow(["Metadata Key", "Value"]);
  metaHdr.eachCell((cell) => {
    cell.fill = headerFill;
    cell.font = headerFont;
  });
  metaSheet.addRow(["Report Type", result.reportType]);
  metaSheet.addRow(["Currency", "INR"]);
  metaSheet.addRow(["Formula Injection Protection", "Enabled (prefixed leading =,+,-,@,tab,CR)"]);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
