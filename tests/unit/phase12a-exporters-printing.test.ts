import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { encodeCode128B } from "@/modules/printing/barcode-svg";
import { buildEscPosReceiptBytes } from "@/modules/printing/escpos";
import { buildPnlPdf, buildSaleInvoicePdf } from "@/modules/reports/pdf-exporter";
import { buildMultiSheetReportXlsx } from "@/modules/reports/xlsx-exporter";
import {
  buildBillShareText,
  buildWaMeUrl,
  normalizeIndianPhone,
} from "@/modules/whatsapp/whatsapp.service";
import type { ManagementPnlReport } from "@/modules/accounting/pnl.service";
import type { ReportResult } from "@/modules/reports/reports.queries";

describe("Phase 12A Unit Tests — Exporters, Printing & WhatsApp Helpers", () => {
  it("encodes Code128-B barcode deterministically with valid SVG output", () => {
    const first = encodeCode128B("8901491101837");
    const second = encodeCode128B("8901491101837");

    expect(first.codeValue).toBe("8901491101837");
    expect(first.bars).toEqual(second.bars);
    expect(first.bars.length).toBeGreaterThan(20);
    expect(first.svg).toContain("<svg");
    expect(first.svg).toContain("</svg>");
    expect(first.totalModules).toBeGreaterThan(100);
  });

  it("generates ESC/POS thermal receipt bytes with init and cut sequences", () => {
    const bytes = buildEscPosReceiptBytes({
      paperWidth: 80,
      store: {
        name: "Shree Ganesh Kirana",
        address: "MG Road, Pune",
        phone: "9876543210",
        gstin: null,
        receiptHeader: "Welcome!",
        receiptFooter: "Dhanyavaad!",
      },
      invoiceNumber: "INV-0001",
      saleDate: "2026-12-18T10:00:00.000Z",
      customerName: "Ramesh",
      cashierName: "Asha",
      items: [
        {
          productName: "Toor Dal 1kg",
          unitQty: "2.000",
          unitSymbol: "kg",
          unitPrice: "150.00",
          lineTotal: "300.00",
        },
      ],
      discountAmount: "0.00",
      taxableAmount: "300.00",
      taxAmount: "0.00",
      grandTotal: "300.00",
      paidAmount: "200.00",
      creditAmount: "100.00",
      payments: [{ paymentMethod: "CASH", amount: "200.00" }],
    });

    // Starts with ESC @ (0x1B 0x40)
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    // Ends with GS V 0 (0x1D 0x56 0x00)
    expect(bytes[bytes.length - 3]).toBe(0x1d);
    expect(bytes[bytes.length - 2]).toBe(0x56);
    expect(bytes[bytes.length - 1]).toBe(0x00);

    const ascii = Buffer.from(bytes).toString("ascii");
    expect(ascii).toContain("Shree Ganesh Kirana");
    expect(ascii).toContain("Toor Dal 1kg");
    expect(ascii).toContain("UDHAAR DUE");
    expect(ascii).toContain("Rs.300.00");
  });

  it("normalizes Indian mobile numbers and builds wa.me URLs & bill text", () => {
    expect(normalizeIndianPhone("9876543210")).toBe("919876543210");
    expect(normalizeIndianPhone("+91 98765-43210")).toBe("919876543210");
    expect(normalizeIndianPhone("09876543210")).toBe("919876543210");
    expect(() => normalizeIndianPhone("12345")).toThrow();

    const text = buildBillShareText({
      storeName: "Kirana Mart",
      invoiceNumber: "INV-0042",
      saleDate: "2026-12-18T10:00:00.000Z",
      customerName: "Sunita",
      grandTotal: "450.00",
      paidAmount: "450.00",
      creditAmount: "0.00",
      items: [
        { productName: "Sugar", unitQty: "2", unitSymbol: "kg", lineTotal: "90.00" },
      ],
    });
    expect(text).toContain("*Kirana Mart*");
    expect(text).toContain("INV-0042");
    expect(text).toContain("₹450.00");

    const url = buildWaMeUrl("9876543210", text);
    expect(url.startsWith("https://wa.me/919876543210?text=")).toBe(true);
  });

  it("builds multi-sheet Excel (.xlsx) workbook with formula-injection protection", async () => {
    const sampleReport: ReportResult = {
      reportType: "sales",
      title: "Sales Register",
      description: "Daily invoices",
      supportsDateRange: true,
      period: { fromDate: "2026-12-01", toDate: "2026-12-18" },
      columns: [
        { key: "invoiceNumber", label: "Invoice #", format: "text" },
        { key: "customerName", label: "Customer", format: "text" },
        { key: "grandTotal", label: "Total (₹)", align: "right", format: "money" },
      ],
      rows: [
        { invoiceNumber: "INV-1", customerName: "=CMD('calc')", grandTotal: "250.50" },
      ],
      summary: [{ label: "Net Sales", value: "250.50", format: "money" }],
      meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
    };

    const buffer = await buildMultiSheetReportXlsx(sampleReport);
    expect(buffer[0]).toBe(0x50); // 'P'
    expect(buffer[1]).toBe(0x4b); // 'K' (ZIP archive)

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Summary", "Report Data", "Metadata"]);

    const dataSheet = wb.getWorksheet("Report Data")!;
    expect(dataSheet.getRow(2).getCell(2).value).toBe("'=CMD('calc')");
    expect(dataSheet.getRow(2).getCell(3).value).toBe(250.5);
  });

  it("builds valid PDF documents for GST Invoice and Management P&L", async () => {
    const salePdf = await buildSaleInvoicePdf({
      id: "00000000-0000-0000-0000-000000000001",
      invoiceNumber: "INV-0009",
      status: "COMPLETED",
      saleDate: "2026-12-18T10:00:00.000Z",
      dueDate: null,
      store: {
        name: "Test Kirana",
        address: "Main Bazaar",
        phone: "9876543210",
        gstin: "27ABCDE1234F1Z5",
        gstRegistrationType: "REGULAR",
        receiptHeader: null,
        receiptFooter: "Thank you!",
      },
      customer: {
        id: "c1",
        name: "Ramesh",
        phone: "9876500000",
        address: null,
        gstin: null,
      },
      cashier: { id: "u1", fullName: "Owner" },
      voidReason: null,
      voidedByName: null,
      voidedAt: null,
      subtotalGross: "100.00",
      discountAmount: "0.00",
      taxableAmount: "95.24",
      taxAmount: "4.76",
      roundOffAmount: "0.00",
      grandTotal: "100.00",
      paidAmount: "100.00",
      creditAmount: "0.00",
      notes: null,
      items: [
        {
          id: "i1",
          productId: "p1",
          unitId: "u1",
          productName: "Besan 1kg",
          sku: "BSN-1",
          hsnCode: "1106",
          unitSymbol: "kg",
          unitQty: "1.000",
          conversionFactor: "1.000000",
          baseQty: "1.000",
          returnedBaseQty: "0.000",
          remainingReturnableBaseQty: "1.000",
          unitPrice: "100.00",
          mrp: "110.00",
          discountAmount: "0.00",
          taxMode: "INCLUSIVE",
          gstRate: "5.00",
          taxableAmount: "95.24",
          taxAmount: "4.76",
          lineTotal: "100.00",
        },
      ],
      payments: [
        {
          id: "pay1",
          paymentMethod: "UPI",
          amount: "100.00",
          referenceNumber: "UPI123",
          receivedAt: "2026-12-18T10:00:00.000Z",
        },
      ],
      returns: [],
    });

    expect(salePdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const pnlStub: ManagementPnlReport = {
      storeName: "Test Kirana",
      timezone: "Asia/Kolkata",
      preset: "this_month",
      period: {
        fromDate: "2026-12-01",
        toDate: "2026-12-18",
        previousFromDate: "2026-11-13",
        previousToDate: "2026-11-30",
      },
      current: {
        grossSalesRevenue: "1000.00",
        salesReturns: "0.00",
        netRevenue: "1000.00",
        cogs: "750.00",
        grossProfit: "250.00",
        grossMarginPct: "25.00",
        operatingExpenses: "50.00",
        inventoryShrinkage: "0.00",
        cashOverShort: "0.00",
        roundingAdjustment: "0.00",
        totalOperatingCosts: "50.00",
        netOperatingProfit: "200.00",
        netMarginPct: "20.00",
        expenseBreakdown: [{ categoryId: "e1", categoryName: "Electricity", amount: "50.00" }],
      },
      previous: {
        grossSalesRevenue: "800.00",
        salesReturns: "0.00",
        netRevenue: "800.00",
        cogs: "600.00",
        grossProfit: "200.00",
        grossMarginPct: "25.00",
        operatingExpenses: "40.00",
        inventoryShrinkage: "0.00",
        cashOverShort: "0.00",
        roundingAdjustment: "0.00",
        totalOperatingCosts: "40.00",
        netOperatingProfit: "160.00",
        netMarginPct: "20.00",
        expenseBreakdown: [],
      },
      comparison: {
        netRevenue: { deltaAmount: "200.00", deltaPct: "25.00" },
        grossProfit: { deltaAmount: "50.00", deltaPct: "25.00" },
        totalOperatingCosts: { deltaAmount: "10.00", deltaPct: "25.00" },
        netOperatingProfit: { deltaAmount: "40.00", deltaPct: "25.00" },
      },
      periodCashFlow: {
        cashIn: "500.00",
        cashOut: "50.00",
        upiIn: "500.00",
        upiOut: "0.00",
        cardIn: "0.00",
        bankIn: "0.00",
        bankOut: "0.00",
        totalCollectionsIn: "1000.00",
        totalOutflowsOut: "50.00",
        netCashAndBankFlow: "950.00",
      },
      excludedOwnerMovements: { ownerCapitalIntroduced: "0.00", ownerDrawings: "0.00" },
      reconciliation: {
        ok: true,
        checkedAt: "2026-12-18T10:00:00.000Z",
        passedCount: 7,
        totalChecks: 7,
        checks: [],
        controlBalances: {
          cashInHand1000: "500.00",
          bankUpi1010: "500.00",
          customerReceivables1200: "0.00",
          inventoryAsset1300: "0.00",
          gstInputCredit1400: "0.00",
          supplierPayables2000: "0.00",
          gstOutputPayable2100: "0.00",
          ownerCapital3000: "0.00",
          ownerDrawings3100: "0.00",
        },
      },
    };

    const pnlPdf = await buildPnlPdf(pnlStub);
    expect(pnlPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });
});
