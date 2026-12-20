import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, roundQty, toDecimal } from "@/shared/decimal/money";
import { resolvePnlDateWindows, type PnlPreset } from "@/modules/accounting/pnl.math";
import { computePeriodStatement } from "@/modules/accounting/pnl.service";
import type { AuthContext } from "@/modules/auth/session";
import { getCurrentCashRegisterState } from "@/modules/cashbook/register.service";
import { listCustomers } from "@/modules/customers/customer.queries";

export const dashboardQuerySchema = z.object({
  preset: z
    .enum(["today", "this_week", "this_month", "last_month", "fy_ytd", "custom"])
    .optional()
    .default("today"),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
});

export type DashboardQueryInput = z.infer<typeof dashboardQuerySchema>;

export interface DashboardDailyTrendPoint {
  date: string;
  label: string;
  salesCount: number;
  netSales: number;
  grossProfit?: number;
  expenses?: number;
}

export interface DashboardData {
  storeName: string;
  role: AuthContext["role"];
  visibility: {
    canViewPnl: boolean;
    canViewCost: boolean;
    canViewCustomers: boolean;
    canViewSuppliers: boolean;
  };
  period: {
    preset: PnlPreset;
    fromDate: string;
    toDate: string;
    trendFromDate: string;
    trendToDate: string;
  };
  registerStatus: {
    isOpen: boolean;
    expectedClosingCash: string | null;
    openingCash: string | null;
    heldBillsCount: number;
  };
  profitability: null | {
    grossSalesRevenue: string;
    salesReturns: string;
    netRevenue: string;
    cogs: string;
    grossProfit: string;
    grossMarginPct: string;
    operatingExpenses: string;
    inventoryShrinkage: string;
    cashOverShort: string;
    netOperatingProfit: string;
    netMarginPct: string;
  };
  salesActivity: {
    completedBillsCount: number;
    grossBilledTotal: string; // Customer-facing billed amount incl. GST
  };
  collections: {
    cashCollected: string;
    upiCollected: string;
    cardCollected: string;
    bankCollected: string;
    totalDigitalCollected: string;
    totalCollected: string;
  };
  positions: {
    inventoryValuation: string | null;
    customerReceivables: string | null;
    overdueCustomersCount: number;
    supplierPayables: string | null;
    overdueSuppliersCount: number;
  };
  alerts: {
    lowStockItems: Array<{
      productId: string;
      name: string;
      sku: string;
      unitSymbol: string;
      onHandQty: string;
      minStockLevel: string;
    }>;
    expiringBatches: Array<{
      batchId: string;
      productId: string;
      productName: string;
      batchNumber: string;
      expiryDate: string;
      remainingQty: string;
      daysToExpiry: number;
    }>;
    overdueCustomers: Array<{
      id: string;
      name: string;
      phone: string | null;
      overdueAmount: string;
      currentBalance: string;
    }>;
  };
  recentTransactions: Array<{
    id: string;
    kind: "SALE" | "PURCHASE" | "EXPENSE" | "UDHAAR_RECEIPT";
    reference: string;
    partyName: string;
    amount: string;
    status: string;
    timestamp: string;
    href: string;
  }>;
  trends: {
    dailySeries: DashboardDailyTrendPoint[];
    expenseBreakdown: Array<{ name: string; amount: number }>;
    paymentMix: Array<{ channel: string; amount: number }>;
  };
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function toIstDayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export async function getDashboardData(
  auth: AuthContext,
  rawQuery?: Partial<DashboardQueryInput>,
): Promise<DashboardData> {
  const query = dashboardQuerySchema.parse(rawQuery ?? {});
  const storeId = auth.storeId;
  const tz = auth.store.timezone || "Asia/Kolkata";
  const permSet = new Set(auth.permissions);

  const canViewPnl = permSet.has("finance:view_pnl");
  const canViewCost = permSet.has("product:view_cost");
  const canViewCustomers = permSet.has("customer:read_write");
  const canViewSuppliers = permSet.has("supplier:read_write");

  const windows = resolvePnlDateWindows({
    preset: query.preset,
    fromDate: query.from,
    toDate: query.to,
    timeZone: tz,
  });

  // For single-day ("today"), trend charts display trailing 7 days for visual clarity
  const trendFromDate =
    windows.current.fromDate === windows.current.toDate
      ? shiftIsoDate(windows.current.toDate, -6)
      : windows.current.fromDate;
  const trendToDate = windows.current.toDate;
  const trendStartUtc = new Date(`${trendFromDate}T00:00:00.000+05:30`);
  const trendEndUtc = windows.current.endUtc;

  // Run sections cleanly without overwhelming small Postgres/PGlite connection pools
  const registerState = await getCurrentCashRegisterState(storeId);

  const pnlStatement = canViewPnl
    ? await computePeriodStatement(storeId, windows.current.startUtc, windows.current.endUtc)
    : null;

  const salesSummaryAgg = await prisma.sale.aggregate({
    where: {
      storeId,
      status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
      saleDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    _count: { _all: true },
    _sum: { grandTotal: true },
  });

  const cashbookInAgg = await prisma.cashbookEntry.groupBy({
    by: ["paymentChannel"],
    where: {
      storeId,
      direction: "IN",
      entryDate: { gte: windows.current.startUtc, lte: windows.current.endUtc },
    },
    _sum: { amount: true },
  });

  const sumChannelIn = (channel: "CASH" | "UPI" | "CARD" | "BANK_TRANSFER") => {
    const match = cashbookInAgg.find((c) => c.paymentChannel === channel);
    return roundMoney(toDecimal(match?._sum.amount ?? 0));
  };

  const cashCollected = sumChannelIn("CASH");
  const upiCollected = sumChannelIn("UPI");
  const cardCollected = sumChannelIn("CARD");
  const bankCollected = sumChannelIn("BANK_TRANSFER");
  const totalDigitalCollected = roundMoney(upiCollected.plus(cardCollected).plus(bankCollected));
  const totalCollected = roundMoney(cashCollected.plus(totalDigitalCollected));

  // Positions: Inventory Valuation, Receivables, Payables
  let inventoryValuation: string | null = null;
  if (canViewCost) {
    const invAgg = await prisma.inventoryBalance.aggregate({
      where: { storeId },
      _sum: { inventoryAssetValue: true },
    });
    inventoryValuation = formatFixedMoney(roundMoney(invAgg._sum.inventoryAssetValue ?? 0));
  }

  let customerReceivables: string | null = null;
  let overdueCustomersCount = 0;
  let overdueCustomersList: DashboardData["alerts"]["overdueCustomers"] = [];
  if (canViewCustomers) {
    const custDir = await listCustomers(storeId, {
      isActive: "true",
      page: 1,
      pageSize: 100,
    });
    customerReceivables = custDir.summary.totalReceivable;
    overdueCustomersCount = custDir.summary.overdueCount;
    overdueCustomersList = custDir.items
      .filter((c) => c.isOverdue)
      .sort((a, b) => Number(b.overdueAmount) - Number(a.overdueAmount))
      .slice(0, 6)
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        overdueAmount: c.overdueAmount,
        currentBalance: c.currentBalance,
      }));
  }

  let supplierPayables: string | null = null;
  let overdueSuppliersCount = 0;
  if (canViewSuppliers) {
    const [supAgg, overduePurchases] = await Promise.all([
      prisma.supplier.aggregate({
        where: { storeId, isActive: true, currentPayableBalance: { gt: 0 } },
        _sum: { currentPayableBalance: true },
      }),
      prisma.purchase.findMany({
        where: {
          storeId,
          balanceDue: { gt: 0 },
          dueDate: { lt: new Date() },
          status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
        },
        select: { supplierId: true },
        distinct: ["supplierId"],
      }),
    ]);
    supplierPayables = formatFixedMoney(roundMoney(supAgg._sum.currentPayableBalance ?? 0));
    overdueSuppliersCount = overduePurchases.length;
  }

  // Alerts: Low Stock & Expiring Batches
  const productsWithBalances = await prisma.product.findMany({
    where: { storeId, isActive: true, minStockLevel: { gt: 0 } },
    select: {
      id: true,
      name: true,
      sku: true,
      minStockLevel: true,
      baseUnit: { select: { symbol: true } },
      inventoryBalance: { select: { onHandQty: true } },
    },
  });

  const lowStockItems = productsWithBalances
    .filter((p) => {
      const onHand = toDecimal(p.inventoryBalance?.onHandQty ?? 0);
      return onHand.lessThanOrEqualTo(toDecimal(p.minStockLevel));
    })
    .sort((a, b) => {
      const aQty = toDecimal(a.inventoryBalance?.onHandQty ?? 0).toNumber();
      const bQty = toDecimal(b.inventoryBalance?.onHandQty ?? 0).toNumber();
      return aQty - bQty;
    })
    .slice(0, 8)
    .map((p) => ({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      unitSymbol: p.baseUnit.symbol,
      onHandQty: roundQty(p.inventoryBalance?.onHandQty ?? 0).toFixed(3),
      minStockLevel: roundQty(p.minStockLevel).toFixed(3),
    }));

  const expiryThreshold = new Date(Date.now() + 30 * 86_400_000);
  const rawExpiringBatches = await prisma.inventoryBatch.findMany({
    where: {
      storeId,
      remainingQty: { gt: 0 },
      expiryDate: { lte: expiryThreshold },
    },
    include: { product: { select: { name: true } } },
    orderBy: [{ expiryDate: "asc" }],
    take: 8,
  });

  const todayMidnightMs = Date.UTC(
    Number(windows.current.toDate.slice(0, 4)),
    Number(windows.current.toDate.slice(5, 7)) - 1,
    Number(windows.current.toDate.slice(8, 10)),
  );

  const expiringBatches = rawExpiringBatches
    .filter((b) => b.expiryDate !== null)
    .map((b) => {
      const expIso = b.expiryDate!.toISOString().slice(0, 10);
      const expMs = Date.UTC(
        Number(expIso.slice(0, 4)),
        Number(expIso.slice(5, 7)) - 1,
        Number(expIso.slice(8, 10)),
      );
      return {
        batchId: b.id,
        productId: b.productId,
        productName: b.product.name,
        batchNumber: b.batchNumber,
        expiryDate: expIso,
        remainingQty: roundQty(b.remainingQty).toFixed(3),
        daysToExpiry: Math.round((expMs - todayMidnightMs) / 86_400_000),
      };
    });

  // Recent Transactions (role-scoped)
  const [recentSales, recentCustomerPays, recentPurchases, recentExpenses] = await Promise.all([
    prisma.sale.findMany({
      where: { storeId, status: { not: "HELD" } },
      include: { customer: { select: { name: true } } },
      orderBy: [{ saleDate: "desc" }],
      take: 6,
    }),
    canViewCustomers
      ? prisma.customerPayment.findMany({
          where: { storeId },
          include: { customer: { select: { name: true } } },
          orderBy: [{ receivedDate: "desc" }],
          take: 4,
        })
      : Promise.resolve([]),
    canViewCost && canViewSuppliers
      ? prisma.purchase.findMany({
          where: { storeId },
          include: { supplier: { select: { name: true } } },
          orderBy: [{ invoiceDate: "desc" }],
          take: 4,
        })
      : Promise.resolve([]),
    canViewPnl
      ? prisma.expense.findMany({
          where: { storeId },
          include: { category: { select: { name: true } } },
          orderBy: [{ expenseDate: "desc" }],
          take: 4,
        })
      : Promise.resolve([]),
  ]);

  const recentTransactions: DashboardData["recentTransactions"] = [
    ...recentSales.map((s) => ({
      id: s.id,
      kind: "SALE" as const,
      reference: s.invoiceNumber ?? "HOLD",
      partyName: s.customer?.name ?? "Walk-in Customer",
      amount: formatFixedMoney(s.grandTotal),
      status: s.status,
      timestamp: s.saleDate.toISOString(),
      href: `/sales/${s.id}`,
    })),
    ...recentCustomerPays.map((p) => ({
      id: p.id,
      kind: "UDHAAR_RECEIPT" as const,
      reference: p.receiptNumber,
      partyName: p.customer.name,
      amount: formatFixedMoney(p.amount),
      status: p.paymentMethod,
      timestamp: p.receivedDate.toISOString(),
      href: `/customers/${p.customerId}`,
    })),
    ...recentPurchases.map((p) => ({
      id: p.id,
      kind: "PURCHASE" as const,
      reference: p.purchaseNumber,
      partyName: p.supplier.name,
      amount: formatFixedMoney(p.grandTotal),
      status: p.status,
      timestamp: p.invoiceDate.toISOString(),
      href: `/purchases/${p.id}`,
    })),
    ...recentExpenses.map((e) => ({
      id: e.id,
      kind: "EXPENSE" as const,
      reference: e.expenseNumber,
      partyName: e.payeeName ? `${e.category.name} — ${e.payeeName}` : e.category.name,
      amount: formatFixedMoney(e.amount),
      status: e.status,
      timestamp: e.expenseDate.toISOString(),
      href: `/expenses`,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 10);

  // Daily Trend Series across [trendFromDate, trendToDate]
  const dayBuckets = new Map<
    string,
    { salesCount: number; netSales: number; grossProfit: number; expenses: number }
  >();
  let cursorDay = trendFromDate;
  while (cursorDay <= trendToDate) {
    dayBuckets.set(cursorDay, { salesCount: 0, netSales: 0, grossProfit: 0, expenses: 0 });
    cursorDay = shiftIsoDate(cursorDay, 1);
  }

  const trendSales = await prisma.sale.findMany({
    where: {
      storeId,
      status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
      saleDate: { gte: trendStartUtc, lte: trendEndUtc },
    },
    select: { saleDate: true, taxableAmount: true, totalCogs: true },
  });

  for (const s of trendSales) {
    const key = toIstDayKey(s.saleDate, tz);
    const b = dayBuckets.get(key);
    if (!b) continue;
    b.salesCount += 1;
    const net = roundMoney(s.taxableAmount).toNumber();
    const gp = roundMoney(toDecimal(s.taxableAmount).minus(toDecimal(s.totalCogs))).toNumber();
    b.netSales = Number((b.netSales + net).toFixed(2));
    b.grossProfit = Number((b.grossProfit + gp).toFixed(2));
  }

  if (canViewPnl) {
    const [trendReturns, trendExpenses] = await Promise.all([
      prisma.salesReturn.findMany({
        where: {
          storeId,
          returnDate: { gte: trendStartUtc, lte: trendEndUtc },
        },
        select: { returnDate: true, taxableAmount: true, totalCogsReversed: true },
      }),
      prisma.expense.findMany({
        where: {
          storeId,
          status: "POSTED",
          expenseDate: { gte: trendStartUtc, lte: trendEndUtc },
        },
        select: { expenseDate: true, amount: true },
      }),
    ]);

    for (const r of trendReturns) {
      const key = toIstDayKey(r.returnDate, tz);
      const b = dayBuckets.get(key);
      if (!b) continue;
      const taxRev = roundMoney(r.taxableAmount).toNumber();
      const gpRev = roundMoney(
        toDecimal(r.taxableAmount).minus(toDecimal(r.totalCogsReversed)),
      ).toNumber();
      b.netSales = Number((b.netSales - taxRev).toFixed(2));
      b.grossProfit = Number((b.grossProfit - gpRev).toFixed(2));
    }

    for (const e of trendExpenses) {
      const key = toIstDayKey(e.expenseDate, tz);
      const b = dayBuckets.get(key);
      if (!b) continue;
      b.expenses = Number((b.expenses + roundMoney(e.amount).toNumber()).toFixed(2));
    }
  }

  const dailySeries: DashboardDailyTrendPoint[] = Array.from(dayBuckets.entries()).map(
    ([iso, vals]) => ({
      date: iso,
      label: iso.slice(5),
      salesCount: vals.salesCount,
      netSales: vals.netSales,
      ...(canViewPnl
        ? {
            grossProfit: vals.grossProfit,
            expenses: vals.expenses,
          }
        : {}),
    }),
  );

  const expenseBreakdown =
    canViewPnl && pnlStatement
      ? pnlStatement.expenseBreakdown.map((e) => ({
          name: e.categoryName,
          amount: Number(e.amount),
        }))
      : [];

  const paymentMix = [
    { channel: "CASH", amount: cashCollected.toNumber() },
    { channel: "UPI", amount: upiCollected.toNumber() },
    { channel: "CARD", amount: cardCollected.toNumber() },
    { channel: "BANK", amount: bankCollected.toNumber() },
  ].filter((x) => x.amount > 0);

  return {
    storeName: auth.store.name,
    role: auth.role,
    visibility: {
      canViewPnl,
      canViewCost,
      canViewCustomers,
      canViewSuppliers,
    },
    period: {
      preset: windows.preset,
      fromDate: windows.current.fromDate,
      toDate: windows.current.toDate,
      trendFromDate,
      trendToDate,
    },
    registerStatus: {
      isOpen: registerState.isOpen,
      expectedClosingCash: registerState.openSession?.expectedClosingCash ?? null,
      openingCash: registerState.openSession?.openingCash ?? null,
      heldBillsCount: registerState.heldBillsCount,
    },
    profitability: pnlStatement
      ? {
          grossSalesRevenue: pnlStatement.grossSalesRevenue,
          salesReturns: pnlStatement.salesReturns,
          netRevenue: pnlStatement.netRevenue,
          cogs: pnlStatement.cogs,
          grossProfit: pnlStatement.grossProfit,
          grossMarginPct: pnlStatement.grossMarginPct,
          operatingExpenses: pnlStatement.operatingExpenses,
          inventoryShrinkage: pnlStatement.inventoryShrinkage,
          cashOverShort: pnlStatement.cashOverShort,
          netOperatingProfit: pnlStatement.netOperatingProfit,
          netMarginPct: pnlStatement.netMarginPct,
        }
      : null,
    salesActivity: {
      completedBillsCount: salesSummaryAgg._count._all,
      grossBilledTotal: formatFixedMoney(roundMoney(salesSummaryAgg._sum.grandTotal ?? 0)),
    },
    collections: {
      cashCollected: formatFixedMoney(cashCollected),
      upiCollected: formatFixedMoney(upiCollected),
      cardCollected: formatFixedMoney(cardCollected),
      bankCollected: formatFixedMoney(bankCollected),
      totalDigitalCollected: formatFixedMoney(totalDigitalCollected),
      totalCollected: formatFixedMoney(totalCollected),
    },
    positions: {
      inventoryValuation,
      customerReceivables,
      overdueCustomersCount,
      supplierPayables,
      overdueSuppliersCount,
    },
    alerts: {
      lowStockItems,
      expiringBatches,
      overdueCustomers: overdueCustomersList,
    },
    recentTransactions,
    trends: {
      dailySeries,
      expenseBreakdown,
      paymentMix,
    },
  };
}
