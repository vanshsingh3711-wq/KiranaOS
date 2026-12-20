import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import {
  computeMarginPct,
  computePeriodDelta,
  resolvePnlDateWindows,
  type PnlPreset,
} from "@/modules/accounting/pnl.math";
import {
  verifyIntegrity,
  type StoreIntegrityReport,
} from "@/modules/accounting/reconciliation.service";

export const pnlQuerySchema = z.object({
  preset: z
    .enum(["today", "this_week", "this_month", "last_month", "fy_ytd", "custom"])
    .optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
});

export type PnlQueryInput = z.infer<typeof pnlQuerySchema>;

export interface ExpenseCategoryBreakdownRow {
  categoryId: string | null;
  categoryName: string;
  amount: string;
}

export interface PnlStatementNumbers {
  grossSalesRevenue: string; // GL 4000 net (Credit - Debit)
  salesReturns: string; // GL 4100 net (Debit - Credit)
  netRevenue: string; // 4000 - 4100 (Excl. GST)
  cogs: string; // GL 5000 net (Debit - Credit)
  grossProfit: string; // netRevenue - cogs
  grossMarginPct: string;
  operatingExpenses: string; // GL 6300 net (Debit - Credit)
  inventoryShrinkage: string; // GL 6100 net (Debit - Credit)
  cashOverShort: string; // GL 6200 net (Debit - Credit; + = short/loss, - = over/gain)
  roundingAdjustment: string; // GL 6400 net (Debit - Credit)
  totalOperatingCosts: string; // 6300 + 6100 + 6200 + 6400
  netOperatingProfit: string; // grossProfit - totalOperatingCosts
  netMarginPct: string;
  expenseBreakdown: ExpenseCategoryBreakdownRow[];
}

export interface PeriodCashFlowSummary {
  cashIn: string;
  cashOut: string;
  upiIn: string;
  upiOut: string;
  cardIn: string;
  bankIn: string;
  bankOut: string;
  totalCollectionsIn: string;
  totalOutflowsOut: string;
  netCashAndBankFlow: string;
}

export interface ChannelSalesSplit {
  counterPos: { count: number; taxableRevenue: string; grandTotal: string };
  onlineOrders: { count: number; taxableRevenue: string; grandTotal: string };
}

export interface ManagementPnlReport {
  storeName: string;
  timezone: string;
  preset: PnlPreset;
  period: {
    fromDate: string;
    toDate: string;
    previousFromDate: string;
    previousToDate: string;
  };
  current: PnlStatementNumbers;
  previous: PnlStatementNumbers;
  comparison: {
    netRevenue: { deltaAmount: string; deltaPct: string | null };
    grossProfit: { deltaAmount: string; deltaPct: string | null };
    totalOperatingCosts: { deltaAmount: string; deltaPct: string | null };
    netOperatingProfit: { deltaAmount: string; deltaPct: string | null };
  };
  channelSales?: ChannelSalesSplit;
  periodCashFlow: PeriodCashFlowSummary;
  excludedOwnerMovements: {
    ownerCapitalIntroduced: string; // GL 3000 owner capital during period (filtered to OWNER_TX)
    ownerDrawings: string; // GL 3100 owner drawings during period
  };
  reconciliation: StoreIntegrityReport;
}

export async function computePeriodStatement(
  storeId: string,
  startUtc: Date,
  endUtc: Date,
): Promise<PnlStatementNumbers> {
  const [accounts, lineAggs, postedExpenses] = await Promise.all([
    prisma.account.findMany({
      where: {
        storeId,
        code: { in: ["4000", "4100", "5000", "6100", "6200", "6300", "6400"] },
      },
      select: { id: true, code: true },
    }),
    prisma.journalLine.groupBy({
      by: ["accountId"],
      where: {
        journalEntry: {
          storeId,
          entryDate: { gte: startUtc, lte: endUtc },
        },
        account: {
          code: { in: ["4000", "4100", "5000", "6100", "6200", "6300", "6400"] },
        },
      },
      _sum: { debitAmount: true, creditAmount: true },
    }),
    prisma.expense.findMany({
      where: {
        storeId,
        status: "POSTED",
        expenseDate: { gte: startUtc, lte: endUtc },
      },
      select: {
        categoryId: true,
        amount: true,
        category: { select: { name: true } },
      },
    }),
  ]);

  const aggById = new Map(
    lineAggs.map((row) => [
      row.accountId,
      {
        debit: roundMoney(toDecimal(row._sum.debitAmount ?? 0)),
        credit: roundMoney(toDecimal(row._sum.creditAmount ?? 0)),
      },
    ]),
  );

  const idByCode = new Map(accounts.map((a) => [a.code, a.id]));

  const netCredit = (code: string) => {
    const id = idByCode.get(code);
    if (!id) return roundMoney(0);
    const agg = aggById.get(id);
    return agg ? roundMoney(agg.credit.minus(agg.debit)) : roundMoney(0);
  };

  const netDebit = (code: string) => {
    const id = idByCode.get(code);
    if (!id) return roundMoney(0);
    const agg = aggById.get(id);
    return agg ? roundMoney(agg.debit.minus(agg.credit)) : roundMoney(0);
  };

  const grossSalesRevenue = netCredit("4000");
  const salesReturns = netDebit("4100");
  const netRevenue = roundMoney(grossSalesRevenue.minus(salesReturns));
  const cogs = netDebit("5000");
  const grossProfit = roundMoney(netRevenue.minus(cogs));
  const grossMarginPct = computeMarginPct(grossProfit, netRevenue);

  const operatingExpenses = netDebit("6300");
  const inventoryShrinkage = netDebit("6100");
  const cashOverShort = netDebit("6200");
  const roundingAdjustment = netDebit("6400");

  const totalOperatingCosts = roundMoney(
    operatingExpenses
      .plus(inventoryShrinkage)
      .plus(cashOverShort)
      .plus(roundingAdjustment),
  );
  const netOperatingProfit = roundMoney(grossProfit.minus(totalOperatingCosts));
  const netMarginPct = computeMarginPct(netOperatingProfit, netRevenue);

  // Category breakdown from active POSTED expenses during the period
  const byCategoryMap = new Map<
    string,
    { categoryId: string | null; categoryName: string; total: ReturnType<typeof roundMoney> }
  >();
  let categorizedSum = roundMoney(0);

  for (const exp of postedExpenses) {
    const amt = roundMoney(exp.amount);
    categorizedSum = roundMoney(categorizedSum.plus(amt));
    const cur = byCategoryMap.get(exp.categoryId) ?? {
      categoryId: exp.categoryId,
      categoryName: exp.category.name,
      total: roundMoney(0),
    };
    cur.total = roundMoney(cur.total.plus(amt));
    byCategoryMap.set(exp.categoryId, cur);
  }

  // Reconcile any rare direct 6300 GL residual (e.g., if VOID happened in a different date window)
  const residual6300 = roundMoney(operatingExpenses.minus(categorizedSum));
  if (!residual6300.isZero()) {
    byCategoryMap.set("__residual__", {
      categoryId: null,
      categoryName: "Other / Timing Adjustments (GL 6300)",
      total: residual6300,
    });
  }

  const expenseBreakdown: ExpenseCategoryBreakdownRow[] = Array.from(byCategoryMap.values())
    .sort((a, b) => b.total.minus(a.total).toNumber())
    .map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      amount: formatFixedMoney(row.total),
    }));

  return {
    grossSalesRevenue: formatFixedMoney(grossSalesRevenue),
    salesReturns: formatFixedMoney(salesReturns),
    netRevenue: formatFixedMoney(netRevenue),
    cogs: formatFixedMoney(cogs),
    grossProfit: formatFixedMoney(grossProfit),
    grossMarginPct,
    operatingExpenses: formatFixedMoney(operatingExpenses),
    inventoryShrinkage: formatFixedMoney(inventoryShrinkage),
    cashOverShort: formatFixedMoney(cashOverShort),
    roundingAdjustment: formatFixedMoney(roundingAdjustment),
    totalOperatingCosts: formatFixedMoney(totalOperatingCosts),
    netOperatingProfit: formatFixedMoney(netOperatingProfit),
    netMarginPct,
    expenseBreakdown,
  };
}

async function computePeriodCashFlow(
  storeId: string,
  startUtc: Date,
  endUtc: Date,
): Promise<PeriodCashFlowSummary> {
  const grouped = await prisma.cashbookEntry.groupBy({
    by: ["paymentChannel", "direction"],
    where: {
      storeId,
      entryDate: { gte: startUtc, lte: endUtc },
    },
    _sum: { amount: true },
  });

  const sumFor = (channel: "CASH" | "UPI" | "CARD" | "BANK_TRANSFER", dir: "IN" | "OUT") => {
    const match = grouped.find((g) => g.paymentChannel === channel && g.direction === dir);
    return roundMoney(toDecimal(match?._sum.amount ?? 0));
  };

  const cashIn = sumFor("CASH", "IN");
  const cashOut = sumFor("CASH", "OUT");
  const upiIn = sumFor("UPI", "IN");
  const upiOut = sumFor("UPI", "OUT");
  const cardIn = sumFor("CARD", "IN");
  const cardOut = sumFor("CARD", "OUT");
  const bankIn = sumFor("BANK_TRANSFER", "IN");
  const bankOut = sumFor("BANK_TRANSFER", "OUT");

  const totalCollectionsIn = roundMoney(cashIn.plus(upiIn).plus(cardIn).plus(bankIn));
  const totalOutflowsOut = roundMoney(cashOut.plus(upiOut).plus(cardOut).plus(bankOut));
  const netCashAndBankFlow = roundMoney(totalCollectionsIn.minus(totalOutflowsOut));

  return {
    cashIn: formatFixedMoney(cashIn),
    cashOut: formatFixedMoney(cashOut),
    upiIn: formatFixedMoney(upiIn),
    upiOut: formatFixedMoney(upiOut),
    cardIn: formatFixedMoney(cardIn),
    bankIn: formatFixedMoney(bankIn),
    bankOut: formatFixedMoney(bankOut),
    totalCollectionsIn: formatFixedMoney(totalCollectionsIn),
    totalOutflowsOut: formatFixedMoney(totalOutflowsOut),
    netCashAndBankFlow: formatFixedMoney(netCashAndBankFlow),
  };
}

async function computeExcludedOwnerMovements(
  storeId: string,
  startUtc: Date,
  endUtc: Date,
) {
  const grouped = await prisma.ownerTransaction.groupBy({
    by: ["txType"],
    where: {
      storeId,
      txDate: { gte: startUtc, lte: endUtc },
    },
    _sum: { amount: true },
  });

  const capital = roundMoney(
    toDecimal(grouped.find((g) => g.txType === "OWNER_CAPITAL")?._sum.amount ?? 0),
  );
  const drawings = roundMoney(
    toDecimal(grouped.find((g) => g.txType === "OWNER_DRAWING")?._sum.amount ?? 0),
  );

  return {
    ownerCapitalIntroduced: formatFixedMoney(capital),
    ownerDrawings: formatFixedMoney(drawings),
  };
}

async function computePeriodChannelSales(
  storeId: string,
  startUtc: Date,
  endUtc: Date,
): Promise<ChannelSalesSplit> {
  const sales = await prisma.sale.findMany({
    where: {
      storeId,
      status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
      saleDate: { gte: startUtc, lte: endUtc },
    },
    select: {
      taxableAmount: true,
      grandTotal: true,
      onlineOrder: { select: { id: true } },
    },
  });

  let posCount = 0;
  let posTaxable = roundMoney(0);
  let posGross = roundMoney(0);
  let onlineCount = 0;
  let onlineTaxable = roundMoney(0);
  let onlineGross = roundMoney(0);

  for (const s of sales) {
    if (s.onlineOrder) {
      onlineCount += 1;
      onlineTaxable = roundMoney(onlineTaxable.plus(s.taxableAmount));
      onlineGross = roundMoney(onlineGross.plus(s.grandTotal));
    } else {
      posCount += 1;
      posTaxable = roundMoney(posTaxable.plus(s.taxableAmount));
      posGross = roundMoney(posGross.plus(s.grandTotal));
    }
  }

  return {
    counterPos: {
      count: posCount,
      taxableRevenue: formatFixedMoney(posTaxable),
      grandTotal: formatFixedMoney(posGross),
    },
    onlineOrders: {
      count: onlineCount,
      taxableRevenue: formatFixedMoney(onlineTaxable),
      grandTotal: formatFixedMoney(onlineGross),
    },
  };
}

/**
 * Generates the authoritative Management P&L Report, prior-period comparison,
 * separated cash flows, excluded owner equity summary, and 7-point GL integrity check.
 */
export async function generateManagementPnl(
  storeId: string,
  query: PnlQueryInput,
): Promise<ManagementPnlReport> {
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { name: true, timezone: true },
  });

  const windows = resolvePnlDateWindows({
    preset: query.preset,
    fromDate: query.from ?? query.fromDate,
    toDate: query.to ?? query.toDate,
    timeZone: store.timezone,
  });

  // Run sequentially to avoid exhausting small Postgres / PGlite connection pools under load
  const current = await computePeriodStatement(storeId, windows.current.startUtc, windows.current.endUtc);
  const previous = await computePeriodStatement(
    storeId,
    windows.previous.startUtc,
    windows.previous.endUtc,
  );
  const channelSales = await computePeriodChannelSales(
    storeId,
    windows.current.startUtc,
    windows.current.endUtc,
  );
  const periodCashFlow = await computePeriodCashFlow(
    storeId,
    windows.current.startUtc,
    windows.current.endUtc,
  );
  const excludedOwnerMovements = await computeExcludedOwnerMovements(
    storeId,
    windows.current.startUtc,
    windows.current.endUtc,
  );
  const reconciliation = await verifyIntegrity(storeId);

  return {
    storeName: store.name,
    timezone: store.timezone,
    preset: windows.preset,
    period: {
      fromDate: windows.current.fromDate,
      toDate: windows.current.toDate,
      previousFromDate: windows.previous.fromDate,
      previousToDate: windows.previous.toDate,
    },
    current,
    previous,
    comparison: {
      netRevenue: computePeriodDelta(current.netRevenue, previous.netRevenue),
      grossProfit: computePeriodDelta(current.grossProfit, previous.grossProfit),
      totalOperatingCosts: computePeriodDelta(
        current.totalOperatingCosts,
        previous.totalOperatingCosts,
      ),
      netOperatingProfit: computePeriodDelta(
        current.netOperatingProfit,
        previous.netOperatingProfit,
      ),
    },
    channelSales,
    periodCashFlow,
    excludedOwnerMovements,
    reconciliation,
  };
}
