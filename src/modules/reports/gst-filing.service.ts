import { prisma } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  formatFixedQty,
  roundMoney,
  roundQty,
  toDecimal,
} from "@/shared/decimal/money";
import { resolvePnlDateWindows } from "@/modules/accounting/pnl.math";
import type { PnlQueryInput } from "@/modules/accounting/pnl.service";
import { buildUtf8BomCsv } from "@/modules/reports/csv-exporter";

export interface Gstr1B2bRow {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  customerGstin: string;
  taxableValue: string;
  cgst: string;
  sgst: string;
  invoiceTotal: string;
}

export interface Gstr1B2csRow {
  ratePct: string;
  taxableValue: string;
  cgst: string;
  sgst: string;
  totalTax: string;
}

export interface Gstr1HsnRow {
  hsnCode: string;
  uqc: string;
  netQty: string;
  taxableValue: string;
  cgst: string;
  sgst: string;
  totalValue: string;
}

export interface GstFilingReport {
  disclaimer: string;
  store: {
    name: string;
    gstin: string | null;
    gstRegistrationType: string;
  };
  period: {
    fromDate: string;
    toDate: string;
  };
  gstr1: {
    b2bCount: number;
    b2b: Gstr1B2bRow[];
    b2cs: Gstr1B2csRow[];
    hsn: Gstr1HsnRow[];
  };
  gstr3b: {
    outwardTaxableValue: string;
    outwardCgst: string;
    outwardSgst: string;
    outwardTotalTax: string;
    eligibleItcEligible: boolean;
    inwardTaxableValue: string;
    eligibleItcCgst: string;
    eligibleItcSgst: string;
    eligibleItcTotal: string;
    estimatedNetCashGstPayable: string;
  };
}

export async function generateGstFilingReport(
  storeId: string,
  query: PnlQueryInput,
): Promise<GstFilingReport> {
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { name: true, gstin: true, gstRegistrationType: true, timezone: true },
  });

  const windows = resolvePnlDateWindows({
    preset: query.preset ?? "this_month",
    fromDate: query.from ?? query.fromDate,
    toDate: query.to ?? query.toDate,
    timeZone: store.timezone,
  });

  const sales = await prisma.sale.findMany({
    where: {
      storeId,
      status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
      saleDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    orderBy: [{ saleDate: "asc" }],
    include: {
      customer: { select: { name: true, gstin: true } },
      items: {
        include: { product: { select: { hsnCode: true } } },
      },
    },
  });

  const salesReturns = await prisma.salesReturn.findMany({
    where: {
      storeId,
      returnDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    include: {
      items: {
        include: {
          saleItem: { select: { gstRate: true, unitSymbolSnapshot: true } },
          product: { select: { hsnCode: true } },
        },
      },
    },
  });

  const b2b: Gstr1B2bRow[] = [];
  const b2csMap = new Map<string, { taxable: number; tax: number }>();
  const hsnMap = new Map<
    string,
    { hsnCode: string; uqc: string; qty: number; taxable: number; tax: number; total: number }
  >();

  let outwardTaxable = toDecimal(0);
  let outwardTax = toDecimal(0);

  for (const s of sales) {
    const custGstin = s.customer?.gstin?.trim() || null;
    if (custGstin) {
      const halfTax = roundMoney(toDecimal(s.taxAmount).div(2));
      const sgst = roundMoney(toDecimal(s.taxAmount).minus(halfTax));
      b2b.push({
        invoiceId: s.id,
        invoiceNumber: s.invoiceNumber || s.id,
        invoiceDate: s.saleDate.toISOString().slice(0, 10),
        customerName: s.customer?.name || "Registered Buyer",
        customerGstin: custGstin,
        taxableValue: formatFixedMoney(s.taxableAmount),
        cgst: formatFixedMoney(halfTax),
        sgst: formatFixedMoney(sgst),
        invoiceTotal: formatFixedMoney(s.grandTotal),
      });
    }

    for (const it of s.items) {
      const rateKey = it.gstRate.toFixed(2);
      const tVal = Number(it.taxableAmount);
      const taxVal = Number(it.taxAmount);
      const lineTotal = Number(it.lineTotal);
      outwardTaxable = outwardTaxable.plus(toDecimal(it.taxableAmount));
      outwardTax = outwardTax.plus(toDecimal(it.taxAmount));

      if (!custGstin) {
        const cur = b2csMap.get(rateKey) ?? { taxable: 0, tax: 0 };
        cur.taxable += tVal;
        cur.tax += taxVal;
        b2csMap.set(rateKey, cur);
      }

      const hsn = (it.product.hsnCode || "UNSPECIFIED").toUpperCase();
      const uqc = it.unitSymbolSnapshot.toUpperCase();
      const hk = `${hsn}::${uqc}`;
      const hRow = hsnMap.get(hk) ?? {
        hsnCode: hsn,
        uqc,
        qty: 0,
        taxable: 0,
        tax: 0,
        total: 0,
      };
      hRow.qty += Number(it.unitQty);
      hRow.taxable += tVal;
      hRow.tax += taxVal;
      hRow.total += lineTotal;
      hsnMap.set(hk, hRow);
    }
  }

  // Net off Sales Returns from outward B2CS / HSN / GSTR-3B totals
  for (const sr of salesReturns) {
    for (const rit of sr.items) {
      const rateKey = rit.saleItem.gstRate.toFixed(2);
      outwardTaxable = outwardTaxable.minus(toDecimal(rit.taxableAmount));
      outwardTax = outwardTax.minus(toDecimal(rit.taxAmount));

      const cur = b2csMap.get(rateKey) ?? { taxable: 0, tax: 0 };
      cur.taxable -= Number(rit.taxableAmount);
      cur.tax -= Number(rit.taxAmount);
      b2csMap.set(rateKey, cur);

      const hsn = (rit.product.hsnCode || "UNSPECIFIED").toUpperCase();
      const uqc = rit.saleItem.unitSymbolSnapshot.toUpperCase();
      const hk = `${hsn}::${uqc}`;
      const hRow = hsnMap.get(hk) ?? {
        hsnCode: hsn,
        uqc,
        qty: 0,
        taxable: 0,
        tax: 0,
        total: 0,
      };
      hRow.qty -= Number(rit.baseQty);
      hRow.taxable -= Number(rit.taxableAmount);
      hRow.tax -= Number(rit.taxAmount);
      hRow.total -= Number(rit.lineRefundTotal);
      hsnMap.set(hk, hRow);
    }
  }

  const b2cs: Gstr1B2csRow[] = Array.from(b2csMap.entries())
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([ratePct, sums]) => {
      const totalTax = roundMoney(sums.tax);
      const cgst = roundMoney(totalTax.div(2));
      const sgst = roundMoney(totalTax.minus(cgst));
      return {
        ratePct,
        taxableValue: formatFixedMoney(roundMoney(sums.taxable)),
        cgst: formatFixedMoney(cgst),
        sgst: formatFixedMoney(sgst),
        totalTax: formatFixedMoney(totalTax),
      };
    });

  const hsn: Gstr1HsnRow[] = Array.from(hsnMap.values())
    .sort((a, b) => a.hsnCode.localeCompare(b.hsnCode))
    .map((h) => {
      const totalTax = roundMoney(h.tax);
      const cgst = roundMoney(totalTax.div(2));
      const sgst = roundMoney(totalTax.minus(cgst));
      return {
        hsnCode: h.hsnCode,
        uqc: h.uqc,
        netQty: formatFixedQty(roundQty(h.qty)),
        taxableValue: formatFixedMoney(roundMoney(h.taxable)),
        cgst: formatFixedMoney(cgst),
        sgst: formatFixedMoney(sgst),
        totalValue: formatFixedMoney(roundMoney(h.total)),
      };
    });

  // Inward Input Tax Credit (ITC) only eligible for REGULAR GST dealers
  const eligibleItcEligible = store.gstRegistrationType === "REGULAR";
  const purchases = await prisma.purchase.findMany({
    where: {
      storeId,
      status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
      invoiceDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    select: { subtotalAmount: true, discountAmount: true, taxAmount: true },
  });
  const purchaseReturns = await prisma.purchaseReturn.findMany({
    where: {
      storeId,
      returnDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    select: { totalTaxable: true, totalTax: true },
  });

  let inwardTaxable = toDecimal(0);
  let inwardTax = toDecimal(0);
  for (const p of purchases) {
    inwardTaxable = inwardTaxable.plus(toDecimal(p.subtotalAmount).minus(toDecimal(p.discountAmount)));
    inwardTax = inwardTax.plus(toDecimal(p.taxAmount));
  }
  for (const pr of purchaseReturns) {
    inwardTaxable = inwardTaxable.minus(toDecimal(pr.totalTaxable));
    inwardTax = inwardTax.minus(toDecimal(pr.totalTax));
  }

  const outTaxRound = roundMoney(outwardTax);
  const outCgst = roundMoney(outTaxRound.div(2));
  const outSgst = roundMoney(outTaxRound.minus(outCgst));

  const itcTotalRound = eligibleItcEligible ? roundMoney(inwardTax) : toDecimal(0);
  const itcCgst = roundMoney(itcTotalRound.div(2));
  const itcSgst = roundMoney(itcTotalRound.minus(itcCgst));

  const netPayable = roundMoney(
    outTaxRound.minus(itcTotalRound).lessThan(0)
      ? 0
      : outTaxRound.minus(itcTotalRound),
  );

  return {
    disclaimer:
      "Draft GST Filing Summary generated from store ledgers. Verify HSN classifications, place-of-supply, and ITC eligibility with your Chartered Accountant before uploading to gst.gov.in.",
    store: {
      name: store.name,
      gstin: store.gstin,
      gstRegistrationType: store.gstRegistrationType,
    },
    period: {
      fromDate: windows.current.fromDate,
      toDate: windows.current.toDate,
    },
    gstr1: {
      b2bCount: b2b.length,
      b2b,
      b2cs,
      hsn,
    },
    gstr3b: {
      outwardTaxableValue: formatFixedMoney(roundMoney(outwardTaxable)),
      outwardCgst: formatFixedMoney(outCgst),
      outwardSgst: formatFixedMoney(outSgst),
      outwardTotalTax: formatFixedMoney(outTaxRound),
      eligibleItcEligible,
      inwardTaxableValue: formatFixedMoney(roundMoney(inwardTaxable)),
      eligibleItcCgst: formatFixedMoney(itcCgst),
      eligibleItcSgst: formatFixedMoney(itcSgst),
      eligibleItcTotal: formatFixedMoney(itcTotalRound),
      estimatedNetCashGstPayable: formatFixedMoney(netPayable),
    },
  };
}

export function buildGstr1PortalJson(report: GstFilingReport): string {
  const fp = `${report.period.fromDate.slice(5, 7)}${report.period.fromDate.slice(0, 4)}`;
  const payload = {
    gstin: report.store.gstin || "UNREGISTERED",
    fp,
    b2b: report.gstr1.b2b.map((r) => ({
      ctin: r.customerGstin,
      inv: [
        {
          inum: r.invoiceNumber,
          idt: r.invoiceDate.split("-").reverse().join("-"),
          val: Number(r.invoiceTotal),
          txval: Number(r.taxableValue),
          camt: Number(r.cgst),
          samt: Number(r.sgst),
        },
      ],
    })),
    b2cs: report.gstr1.b2cs.map((r) => ({
      rt: Number(r.ratePct),
      txval: Number(r.taxableValue),
      camt: Number(r.cgst),
      samt: Number(r.sgst),
    })),
    hsn: {
      data: report.gstr1.hsn.map((h, idx) => ({
        num: idx + 1,
        hsn_sc: h.hsnCode,
        uqc: h.uqc,
        qty: Number(h.netQty),
        val: Number(h.totalValue),
        txval: Number(h.taxableValue),
        camt: Number(h.cgst),
        samt: Number(h.sgst),
      })),
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function buildGstr1HsnCsv(report: GstFilingReport): string {
  return buildUtf8BomCsv(
    [
      { key: "hsnCode", label: "HSN Code" },
      { key: "uqc", label: "UQC" },
      { key: "netQty", label: "Net Quantity" },
      { key: "taxableValue", label: "Taxable Value (₹)" },
      { key: "cgst", label: "CGST (₹)" },
      { key: "sgst", label: "SGST (₹)" },
      { key: "totalValue", label: "Total Supply Value (₹)" },
    ],
    report.gstr1.hsn as unknown as Array<Record<string, unknown>>,
  );
}
