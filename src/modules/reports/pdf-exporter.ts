import PDFDocument from "pdfkit";
import type { ManagementPnlReport } from "@/modules/accounting/pnl.service";
import type { getSaleById } from "@/modules/pos/sale.service";

type SaleDetailResult = Awaited<ReturnType<typeof getSaleById>>;

function formatPdfInr(amount: string | number): string {
  const num = Number(amount);
  if (!Number.isFinite(num)) return "Rs. 0.00";
  const sign = num < 0 ? "-" : "";
  const formatted = Math.abs(num).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}Rs. ${formatted}`;
}

function renderPdfBuffer(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    build(doc);
    doc.end();
  });
}

export async function buildSaleInvoicePdf(sale: SaleDetailResult): Promise<Buffer> {
  return renderPdfBuffer((doc) => {
    const left = 40;
    const rightEdge = 555;

    // Header banner
    doc.rect(left, 36, rightEdge - left, 64).fill("#172B4D");
    doc
      .fillColor("#FFFFFF")
      .font("Helvetica-Bold")
      .fontSize(16)
      .text(sale.store.name, left + 14, 46, { width: 320 });
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor("#D8E2F0")
      .text(
        [sale.store.address, sale.store.phone ? `Ph: ${sale.store.phone}` : null]
          .filter(Boolean)
          .join(" | "),
        left + 14,
        66,
        { width: 330 },
      );
    if (sale.store.gstin) {
      doc.text(`GSTIN: ${sale.store.gstin} (${sale.store.gstRegistrationType})`, left + 14, 80);
    }

    doc
      .fillColor("#16B8A6")
      .font("Helvetica-Bold")
      .fontSize(13)
      .text("TAX INVOICE", rightEdge - 165, 48, { width: 150, align: "right" });
    doc
      .fillColor("#FFFFFF")
      .font("Helvetica")
      .fontSize(10)
      .text(sale.invoiceNumber || "HELD BILL", rightEdge - 165, 68, {
        width: 150,
        align: "right",
      });

    // Customer & Meta box
    let y = 114;
    doc.fillColor("#172B4D").font("Helvetica-Bold").fontSize(10);
    doc.text(`Customer: ${sale.customer?.name || "Walk-in Customer"}`, left, y);
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor("#334155")
      .text(
        `Date: ${new Date(sale.saleDate).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`,
        rightEdge - 200,
        y,
        { width: 200, align: "right" },
      );
    y += 14;
    if (sale.customer?.phone) {
      doc.text(`Phone: ${sale.customer.phone}`, left, y);
    }
    doc.text(`Cashier: ${sale.cashier.fullName} | Status: ${sale.status}`, rightEdge - 240, y, {
      width: 240,
      align: "right",
    });
    if (sale.customer?.gstin) {
      y += 13;
      doc.text(`Customer GSTIN: ${sale.customer.gstin}`, left, y);
    }

    if (sale.status === "CANCELLED") {
      y += 16;
      doc.rect(left, y, rightEdge - left, 22).fill("#FEE2E2");
      doc
        .fillColor("#B91C1C")
        .font("Helvetica-Bold")
        .fontSize(9)
        .text(`VOIDED / CANCELLED: ${sale.voidReason || "Reversed"}`, left + 8, y + 6);
      y += 26;
    } else {
      y += 20;
    }

    // Items Table Header
    doc.rect(left, y, rightEdge - left, 22).fill("#F4F7FA");
    doc.fillColor("#172B4D").font("Helvetica-Bold").fontSize(8.5);
    doc.text("#", left + 6, y + 7, { width: 20 });
    doc.text("Item", left + 26, y + 7, { width: 195 });
    doc.text("HSN", left + 225, y + 7, { width: 50 });
    doc.text("Qty", left + 280, y + 7, { width: 65, align: "right" });
    doc.text("Rate", left + 350, y + 7, { width: 60, align: "right" });
    doc.text("GST%", left + 415, y + 7, { width: 35, align: "right" });
    doc.text("Total", left + 455, y + 7, { width: 55, align: "right" });
    y += 26;

    doc.font("Helvetica").fontSize(8.5).fillColor("#0F172A");
    sale.items.forEach((it, idx) => {
      if (y > 720) {
        doc.addPage();
        y = 45;
      }
      doc.text(String(idx + 1), left + 6, y, { width: 20 });
      doc.text(it.productName, left + 26, y, { width: 195 });
      doc.text(it.hsnCode || "-", left + 225, y, { width: 50 });
      doc.text(`${it.unitQty} ${it.unitSymbol}`, left + 280, y, { width: 65, align: "right" });
      doc.text(formatPdfInr(it.unitPrice), left + 350, y, { width: 60, align: "right" });
      doc.text(`${it.gstRate}%`, left + 415, y, { width: 35, align: "right" });
      doc.text(formatPdfInr(it.lineTotal), left + 455, y, { width: 55, align: "right" });
      y += 18;
      doc.moveTo(left, y - 3).lineTo(rightEdge, y - 3).strokeColor("#E2E8F0").lineWidth(0.5).stroke();
    });

    // Totals block
    y += 12;
    const summaryLeft = 330;
    const addSummaryLine = (label: string, val: string, bold = false) => {
      doc
        .font(bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(bold ? 10.5 : 9)
        .fillColor(bold ? "#172B4D" : "#334155");
      doc.text(label, summaryLeft, y, { width: 120 });
      doc.text(val, summaryLeft + 120, y, { width: 105, align: "right" });
      y += bold ? 18 : 14;
    };

    addSummaryLine("Taxable Value:", formatPdfInr(sale.taxableAmount));
    addSummaryLine("GST Amount:", formatPdfInr(sale.taxAmount));
    addSummaryLine("Discount:", `- ${formatPdfInr(sale.discountAmount)}`);
    if (Number(sale.roundOffAmount) !== 0) {
      addSummaryLine("Round Off:", formatPdfInr(sale.roundOffAmount));
    }
    doc.moveTo(summaryLeft, y - 2).lineTo(rightEdge, y - 2).strokeColor("#16B8A6").lineWidth(1).stroke();
    y += 4;
    addSummaryLine("Grand Total:", formatPdfInr(sale.grandTotal), true);
    addSummaryLine("Amount Paid:", formatPdfInr(sale.paidAmount));
    if (Number(sale.creditAmount) > 0) {
      addSummaryLine("Credit / Udhaar:", formatPdfInr(sale.creditAmount), true);
    }

    // Payments list
    if (sale.payments.length > 0) {
      y += 8;
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#172B4D").text("Payments Received:", left, y);
      y += 13;
      doc.font("Helvetica").fontSize(8.5).fillColor("#334155");
      for (const p of sale.payments) {
        doc.text(
          `- ${p.paymentMethod}: ${formatPdfInr(p.amount)}${p.referenceNumber ? ` (Ref: ${p.referenceNumber})` : ""}`,
          left,
          y,
        );
        y += 12;
      }
    }

    // Footer
    y += 18;
    doc
      .font("Helvetica-Oblique")
      .fontSize(8.5)
      .fillColor("#64748B")
      .text(
        sale.store.receiptFooter || "Thank you for shopping with us! Generated by KiranaOS.",
        left,
        y,
        { width: rightEdge - left, align: "center" },
      );
  });
}

export async function buildPnlPdf(report: ManagementPnlReport): Promise<Buffer> {
  return renderPdfBuffer((doc) => {
    const left = 40;
    const rightEdge = 555;

    // Header banner
    doc.rect(left, 36, rightEdge - left, 60).fill("#172B4D");
    doc
      .fillColor("#FFFFFF")
      .font("Helvetica-Bold")
      .fontSize(15)
      .text(`${report.storeName} — Management Profit & Loss`, left + 14, 48);
    doc
      .fillColor("#16B8A6")
      .font("Helvetica")
      .fontSize(9.5)
      .text(
        `Period: ${report.period.fromDate} to ${report.period.toDate}  |  Prior: ${report.period.previousFromDate} to ${report.period.previousToDate}`,
        left + 14,
        70,
      );

    let y = 112;

    const addSectionHeader = (title: string) => {
      doc.rect(left, y, rightEdge - left, 20).fill("#F4F7FA");
      doc.fillColor("#172B4D").font("Helvetica-Bold").fontSize(10).text(title, left + 8, y + 5);
      y += 26;
    };

    const addRow = (label: string, currentVal: string, prevVal: string, bold = false) => {
      doc
        .font(bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(9.5)
        .fillColor(bold ? "#172B4D" : "#1E293B");
      doc.text(label, left + 8, y, { width: 250 });
      doc.text(formatPdfInr(currentVal), left + 265, y, { width: 115, align: "right" });
      doc.text(formatPdfInr(prevVal), left + 390, y, { width: 115, align: "right" });
      y += 16;
    };

    addSectionHeader("Income Statement (Accrual / Excl. GST)");
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#64748B");
    doc.text("Particulars", left + 8, y, { width: 250 });
    doc.text("Current Period", left + 265, y, { width: 115, align: "right" });
    doc.text("Previous Period", left + 390, y, { width: 115, align: "right" });
    y += 14;

    addRow("Gross Sales Revenue (GL 4000)", report.current.grossSalesRevenue, report.previous.grossSalesRevenue);
    addRow("Less: Sales Returns (GL 4100)", report.current.salesReturns, report.previous.salesReturns);
    addRow("Net Revenue (Excl. GST)", report.current.netRevenue, report.previous.netRevenue, true);
    addRow("Less: Cost of Goods Sold (WAC GL 5000)", report.current.cogs, report.previous.cogs);
    addRow(
      `Gross Profit (${report.current.grossMarginPct}% margin)`,
      report.current.grossProfit,
      report.previous.grossProfit,
      true,
    );
    y += 4;
    addRow("Operating Expenses (GL 6300)", report.current.operatingExpenses, report.previous.operatingExpenses);
    addRow("Inventory Shrinkage / Expiry (GL 6100)", report.current.inventoryShrinkage, report.previous.inventoryShrinkage);
    addRow("Cash Over / Short Variance (GL 6200)", report.current.cashOverShort, report.previous.cashOverShort);
    addRow("Rounding Adjustment (GL 6400)", report.current.roundingAdjustment, report.previous.roundingAdjustment);
    addRow("Total Operating Costs", report.current.totalOperatingCosts, report.previous.totalOperatingCosts, true);
    doc.moveTo(left, y).lineTo(rightEdge, y).strokeColor("#16B8A6").lineWidth(1).stroke();
    y += 6;
    addRow(
      `Net Operating Profit (${report.current.netMarginPct}% margin)`,
      report.current.netOperatingProfit,
      report.previous.netOperatingProfit,
      true,
    );

    y += 10;
    addSectionHeader("Cash Flow & Excluded Owner Equity Movements");
    const addKv = (k: string, v: string) => {
      doc.font("Helvetica").fontSize(9).fillColor("#1E293B");
      doc.text(k, left + 8, y, { width: 300 });
      doc.text(v, left + 315, y, { width: 190, align: "right" });
      y += 15;
    };
    addKv("Total Collections In (Cash / UPI / Card / Bank)", formatPdfInr(report.periodCashFlow.totalCollectionsIn));
    addKv("Total Outflows Out (Purchases / Expenses / Refunds)", formatPdfInr(report.periodCashFlow.totalOutflowsOut));
    addKv("Net Cash & Bank Flow", formatPdfInr(report.periodCashFlow.netCashAndBankFlow));
    addKv("Owner Capital Introduced (Excluded from Revenue)", formatPdfInr(report.excludedOwnerMovements.ownerCapitalIntroduced));
    addKv("Owner Drawings (Excluded from Operating Expenses)", formatPdfInr(report.excludedOwnerMovements.ownerDrawings));

    if (report.current.expenseBreakdown.length > 0) {
      y += 8;
      addSectionHeader("Operating Expense Category Breakdown");
      for (const cat of report.current.expenseBreakdown.slice(0, 12)) {
        addKv(cat.categoryName, formatPdfInr(cat.amount));
      }
    }

    y += 10;
    doc
      .font("Helvetica-Oblique")
      .fontSize(8)
      .fillColor("#64748B")
      .text(
        `GL Integrity Check: ${report.reconciliation.ok ? `BALANCED (${report.reconciliation.passedCount}/${report.reconciliation.totalChecks} checks)` : `${report.reconciliation.passedCount}/${report.reconciliation.totalChecks} passed`} | Generated ${new Date().toISOString()}`,
        left,
        y,
      );
  });
}
