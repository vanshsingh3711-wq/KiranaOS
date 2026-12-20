import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, roundQty, toDecimal } from "@/shared/decimal/money";
import { forbiddenError, notFoundError } from "@/shared/errors/domain-error";
import { computeMarginPct, resolvePnlDateWindows } from "@/modules/accounting/pnl.math";
import { generateManagementPnl } from "@/modules/accounting/pnl.service";
import type { Permission } from "@/modules/auth/permissions";
import type { AuthContext } from "@/modules/auth/session";
import { listCustomers } from "@/modules/customers/customer.queries";

export const REPORT_TYPES = [
  "pnl",
  "product-profitability",
  "sales",
  "online-sales",
  "purchases",
  "expenses",
  "inventory-valuation",
  "stock-movements",
  "stock-ageing",
  "stock-adjustments",
  "expiry-low-stock",
  "customer-ledgers",
  "supplier-ledgers",
  "cashbook",
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

export interface ReportDefinition {
  type: ReportType;
  title: string;
  description: string;
  group: "FINANCIAL" | "SALES_PARTIES" | "INVENTORY";
  anyPermissions: Permission[];
  supportsDateRange: boolean;
  href: string;
}

export const REPORT_DEFINITIONS: ReadonlyArray<ReportDefinition> = [
  {
    type: "pnl",
    title: "Management Profit & Loss",
    description: "Net revenue (excl. GST), WAC COGS, operating costs, shrinkage & GL reconciliation.",
    group: "FINANCIAL",
    anyPermissions: ["finance:view_pnl"],
    supportsDateRange: true,
    href: "/reports/pnl",
  },
  {
    type: "product-profitability",
    title: "Product Profitability",
    description: "SKU-wise net quantity sold, net sales excl. GST, COGS, gross profit, and margin %.",
    group: "FINANCIAL",
    anyPermissions: ["finance:view_pnl"],
    supportsDateRange: true,
    href: "/reports/product-profitability",
  },
  {
    type: "expenses",
    title: "Operating Expenses Report",
    description: "Category-wise operating expenses and voided reversals (excludes owner drawings).",
    group: "FINANCIAL",
    anyPermissions: ["expense:write", "finance:view_pnl"],
    supportsDateRange: true,
    href: "/reports/expenses",
  },
  {
    type: "cashbook",
    title: "Cashbook & Digital Payments",
    description: "Chronological Cash, UPI, Card, and Bank receipts & payments ledger.",
    group: "FINANCIAL",
    anyPermissions: ["finance:view_pnl", "cashbook:close_day", "cashbook:owner_equity"],
    supportsDateRange: true,
    href: "/reports/cashbook",
  },
  {
    type: "sales",
    title: "Sales Register",
    description: "Completed, returned, and voided sales invoices with GST, channel, and Udhaar breakdown.",
    group: "SALES_PARTIES",
    anyPermissions: ["pos:sell"],
    supportsDateRange: true,
    href: "/reports/sales",
  },
  {
    type: "online-sales",
    title: "Online Store Orders & Fulfillment",
    description: "Customer storefront orders, delivery fees, fulfillment status, payment status, and linked invoices.",
    group: "SALES_PARTIES",
    anyPermissions: ["pos:sell"],
    supportsDateRange: true,
    href: "/reports/online-sales",
  },
  {
    type: "purchases",
    title: "Purchases Register",
    description: "Supplier purchase bills, GST input tax, freight charges, paid amounts, and dues.",
    group: "SALES_PARTIES",
    anyPermissions: ["purchase:write"],
    supportsDateRange: true,
    href: "/reports/purchases",
  },
  {
    type: "customer-ledgers",
    title: "Customer Udhaar Ledgers",
    description: "Customer credit limits, total Udhaar receivables, overdue amounts, and due dates.",
    group: "SALES_PARTIES",
    anyPermissions: ["customer:read_write"],
    supportsDateRange: false,
    href: "/reports/customer-ledgers",
  },
  {
    type: "supplier-ledgers",
    title: "Supplier Payables Ledgers",
    description: "Supplier GSTINs, billing history counts, and current payable balances.",
    group: "SALES_PARTIES",
    anyPermissions: ["supplier:read_write"],
    supportsDateRange: false,
    href: "/reports/supplier-ledgers",
  },
  {
    type: "inventory-valuation",
    title: "Inventory Valuation",
    description: "Current stock on hand, minimum stock levels, and Moving WAC valuation.",
    group: "INVENTORY",
    anyPermissions: ["product:read"],
    supportsDateRange: false,
    href: "/reports/inventory-valuation",
  },
  {
    type: "stock-movements",
    title: "Stock Movement Ledger",
    description: "Immutable stock inward, sales deduction, adjustments, and return history.",
    group: "INVENTORY",
    anyPermissions: ["product:read"],
    supportsDateRange: true,
    href: "/reports/stock-movements",
  },
  {
    type: "stock-ageing",
    title: "Stock Ageing & Velocity",
    description: "Fast-moving, slow-moving, and dead-stock classification based on 30–60d sales.",
    group: "INVENTORY",
    anyPermissions: ["product:read"],
    supportsDateRange: false,
    href: "/reports/stock-ageing",
  },
  {
    type: "stock-adjustments",
    title: "Damage, Expiry & Stock Adjustments",
    description: "Damage write-offs, expiry write-offs, physical stock count variances & shrinkage.",
    group: "INVENTORY",
    anyPermissions: ["product:read"],
    supportsDateRange: true,
    href: "/reports/stock-adjustments",
  },
  {
    type: "expiry-low-stock",
    title: "Expiry & Low-Stock Alerts",
    description: "Products at or below minimum stock alongside expired or expiring-soon batches.",
    group: "INVENTORY",
    anyPermissions: ["product:read"],
    supportsDateRange: false,
    href: "/reports/expiry-low-stock",
  },
];

export const reportQuerySchema = z.object({
  preset: z
    .enum(["today", "this_week", "this_month", "last_month", "fy_ytd", "custom"])
    .optional()
    .default("this_month"),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  search: z.string().trim().optional(),
  channel: z.enum(["CASH", "UPI", "CARD", "BANK_TRANSFER"]).optional(),
  classification: z.enum(["FAST_MOVING", "SLOW_MOVING", "DEAD_STOCK"]).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(200).optional().default(50),
});

export type ReportQueryInput = z.infer<typeof reportQuerySchema>;

export interface ReportColumn {
  key: string;
  label: string;
  align?: "left" | "right";
  format?: "money" | "qty" | "date" | "text" | "badge";
}

export interface ReportResult {
  reportType: ReportType;
  title: string;
  description: string;
  supportsDateRange: boolean;
  period: { fromDate: string; toDate: string };
  columns: ReportColumn[];
  rows: Array<Record<string, string | number | null>>;
  summary: Array<{ label: string; value: string; format?: "money" | "text" }>;
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export function getReportDefinition(reportType: string): ReportDefinition {
  const def = REPORT_DEFINITIONS.find((d) => d.type === reportType);
  if (!def) {
    throw notFoundError(`Unknown report type "${reportType}"`);
  }
  return def;
}

export function assertReportAccess(auth: AuthContext, reportType: string): ReportDefinition {
  const def = getReportDefinition(reportType);
  const permSet = new Set(auth.permissions);
  const allowed = def.anyPermissions.some((p) => permSet.has(p));
  if (!allowed) {
    throw forbiddenError(
      `Role ${auth.role} lacks permission (${def.anyPermissions.join(" or ")}) for report "${reportType}"`,
    );
  }
  return def;
}

function paginateRows<T>(items: T[], page: number, pageSize: number, exportAll: boolean) {
  const total = items.length;
  if (exportAll) {
    return {
      sliced: items,
      meta: { page: 1, pageSize: Math.max(total, 1), total, totalPages: 1 },
    };
  }
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    sliced: items.slice(start, start + pageSize),
    meta: { page: safePage, pageSize, total, totalPages },
  };
}

export async function runReportQuery(
  auth: AuthContext,
  rawType: string,
  rawQuery?: Partial<ReportQueryInput>,
  options?: { exportAll?: boolean },
): Promise<ReportResult> {
  const def = assertReportAccess(auth, rawType);
  const query = reportQuerySchema.parse(rawQuery ?? {});
  const exportAll = Boolean(options?.exportAll);
  const storeId = auth.storeId;
  const tz = auth.store.timezone || "Asia/Kolkata";
  const canViewCost = auth.permissions.includes("product:view_cost");
  const searchTerm = query.search?.trim().toLowerCase() || "";

  const windows = resolvePnlDateWindows({
    preset: query.preset,
    fromDate: query.from,
    toDate: query.to,
    timeZone: tz,
  });
  const { fromDate, toDate, startUtc, endUtc } = windows.current;

  let columns: ReportColumn[] = [];
  let allRows: Array<Record<string, string | number | null>> = [];
  let summary: ReportResult["summary"] = [];

  switch (def.type) {
    case "pnl": {
      const report = await generateManagementPnl(storeId, { from: fromDate, to: toDate });
      columns = [
        { key: "lineItem", label: "P&L Line Item", align: "left", format: "text" },
        { key: "glCode", label: "GL Code", align: "left", format: "text" },
        { key: "currentAmount", label: "Current Period (₹)", align: "right", format: "money" },
        { key: "previousAmount", label: "Prior Period (₹)", align: "right", format: "money" },
      ];
      allRows = [
        {
          lineItem: "Gross Sales Revenue (Excl. GST)",
          glCode: "4000",
          currentAmount: report.current.grossSalesRevenue,
          previousAmount: report.previous.grossSalesRevenue,
        },
        {
          lineItem: "Less: Sales Returns & Allowances",
          glCode: "4100",
          currentAmount: `-${report.current.salesReturns}`,
          previousAmount: `-${report.previous.salesReturns}`,
        },
        {
          lineItem: "Net Revenue (Excl. GST)",
          glCode: "4000-4100",
          currentAmount: report.current.netRevenue,
          previousAmount: report.previous.netRevenue,
        },
        {
          lineItem: "Less: Cost of Goods Sold (Moving WAC)",
          glCode: "5000",
          currentAmount: `-${report.current.cogs}`,
          previousAmount: `-${report.previous.cogs}`,
        },
        {
          lineItem: `Gross Profit (${report.current.grossMarginPct}%)`,
          glCode: "GP",
          currentAmount: report.current.grossProfit,
          previousAmount: report.previous.grossProfit,
        },
        {
          lineItem: "Less: Store Operating Expenses",
          glCode: "6300",
          currentAmount: `-${report.current.operatingExpenses}`,
          previousAmount: `-${report.previous.operatingExpenses}`,
        },
        {
          lineItem: "Less: Inventory Shrinkage & Wastage",
          glCode: "6100",
          currentAmount: `-${report.current.inventoryShrinkage}`,
          previousAmount: `-${report.previous.inventoryShrinkage}`,
        },
        {
          lineItem: "Cash Register Over / Short",
          glCode: "6200",
          currentAmount: report.current.cashOverShort,
          previousAmount: report.previous.cashOverShort,
        },
        {
          lineItem: "Invoice Rounding Adjustment",
          glCode: "6400",
          currentAmount: report.current.roundingAdjustment,
          previousAmount: report.previous.roundingAdjustment,
        },
        {
          lineItem: `Net Operating Profit (${report.current.netMarginPct}%)`,
          glCode: "NOP",
          currentAmount: report.current.netOperatingProfit,
          previousAmount: report.previous.netOperatingProfit,
        },
      ];
      summary = [
        { label: "Net Revenue", value: report.current.netRevenue, format: "money" },
        { label: "Gross Profit", value: report.current.grossProfit, format: "money" },
        { label: "Net Operating Profit", value: report.current.netOperatingProfit, format: "money" },
      ];
      break;
    }

    case "product-profitability": {
      const [saleItems, returnItems] = await Promise.all([
        prisma.saleItem.findMany({
          where: {
            sale: {
              storeId,
              status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
              saleDate: { gte: startUtc, lte: endUtc },
            },
          },
          include: {
            product: { select: { id: true, name: true, sku: true, baseUnit: { select: { symbol: true } } } },
          },
        }),
        prisma.salesReturnItem.findMany({
          where: {
            salesReturn: {
              storeId,
              returnDate: { gte: startUtc, lte: endUtc },
            },
          },
          include: {
            product: { select: { id: true, name: true, sku: true, baseUnit: { select: { symbol: true } } } },
          },
        }),
      ]);

      const skuMap = new Map<
        string,
        {
          name: string;
          sku: string;
          unit: string;
          netQty: ReturnType<typeof roundQty>;
          netRevenue: ReturnType<typeof roundMoney>;
          netCogs: ReturnType<typeof roundMoney>;
        }
      >();

      for (const si of saleItems) {
        const cur = skuMap.get(si.productId) ?? {
          name: si.product.name,
          sku: si.product.sku,
          unit: si.product.baseUnit.symbol,
          netQty: roundQty(0),
          netRevenue: roundMoney(0),
          netCogs: roundMoney(0),
        };
        cur.netQty = roundQty(cur.netQty.plus(si.baseQty));
        cur.netRevenue = roundMoney(cur.netRevenue.plus(si.taxableAmount));
        cur.netCogs = roundMoney(cur.netCogs.plus(si.cogsTotal));
        skuMap.set(si.productId, cur);
      }

      for (const ri of returnItems) {
        const cur = skuMap.get(ri.productId) ?? {
          name: ri.product.name,
          sku: ri.product.sku,
          unit: ri.product.baseUnit.symbol,
          netQty: roundQty(0),
          netRevenue: roundMoney(0),
          netCogs: roundMoney(0),
        };
        cur.netQty = roundQty(cur.netQty.minus(ri.baseQty));
        cur.netRevenue = roundMoney(cur.netRevenue.minus(ri.taxableAmount));
        cur.netCogs = roundMoney(cur.netCogs.minus(ri.cogsReversed));
        skuMap.set(ri.productId, cur);
      }

      columns = [
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "name", label: "Product Name", align: "left", format: "text" },
        { key: "netQtySold", label: "Net Qty Sold", align: "right", format: "qty" },
        { key: "netRevenue", label: "Net Sales (Excl. GST)", align: "right", format: "money" },
        { key: "cogs", label: "COGS (₹)", align: "right", format: "money" },
        { key: "grossProfit", label: "Gross Profit (₹)", align: "right", format: "money" },
        { key: "marginPct", label: "Margin %", align: "right", format: "text" },
      ];

      let totalRev = roundMoney(0);
      let totalGp = roundMoney(0);

      allRows = Array.from(skuMap.values())
        .filter(
          (r) =>
            !searchTerm ||
            r.name.toLowerCase().includes(searchTerm) ||
            r.sku.toLowerCase().includes(searchTerm),
        )
        .map((r) => {
          const gp = roundMoney(r.netRevenue.minus(r.netCogs));
          totalRev = roundMoney(totalRev.plus(r.netRevenue));
          totalGp = roundMoney(totalGp.plus(gp));
          return {
            sku: r.sku,
            name: r.name,
            netQtySold: `${r.netQty.toFixed(3)} ${r.unit}`,
            netRevenue: formatFixedMoney(r.netRevenue),
            cogs: formatFixedMoney(r.netCogs),
            grossProfit: formatFixedMoney(gp),
            marginPct: `${computeMarginPct(gp, r.netRevenue)}%`,
            _sortVal: gp.toNumber(),
          };
        })
        .sort((a, b) => Number(b._sortVal) - Number(a._sortVal))
        .map((row) => ({
          sku: row.sku,
          name: row.name,
          netQtySold: row.netQtySold,
          netRevenue: row.netRevenue,
          cogs: row.cogs,
          grossProfit: row.grossProfit,
          marginPct: row.marginPct,
        }));

      summary = [
        { label: "SKUs Sold", value: String(allRows.length), format: "text" },
        { label: "Total Net Sales", value: formatFixedMoney(totalRev), format: "money" },
        { label: "Total Gross Profit", value: formatFixedMoney(totalGp), format: "money" },
      ];
      break;
    }

    case "sales": {
      const sales = await prisma.sale.findMany({
        where: {
          storeId,
          status: { not: "HELD" },
          saleDate: { gte: startUtc, lte: endUtc },
        },
        include: {
          customer: { select: { name: true } },
          cashier: { select: { fullName: true } },
          onlineOrder: { select: { orderNumber: true, fulfillmentType: true } },
        },
        orderBy: [{ saleDate: "desc" }],
      });

      columns = [
        { key: "date", label: "Date", align: "left", format: "date" },
        { key: "invoiceNumber", label: "Invoice #", align: "left", format: "text" },
        { key: "channel", label: "Channel", align: "left", format: "badge" },
        { key: "customerName", label: "Customer", align: "left", format: "text" },
        { key: "cashierName", label: "Cashier", align: "left", format: "text" },
        { key: "taxableAmount", label: "Taxable (₹)", align: "right", format: "money" },
        { key: "taxAmount", label: "GST (₹)", align: "right", format: "money" },
        { key: "grandTotal", label: "Grand Total (₹)", align: "right", format: "money" },
        { key: "paidAmount", label: "Paid (₹)", align: "right", format: "money" },
        { key: "creditAmount", label: "Udhaar (₹)", align: "right", format: "money" },
        { key: "status", label: "Status", align: "left", format: "badge" },
      ];

      let completedGross = roundMoney(0);
      let posGross = roundMoney(0);
      let onlineGross = roundMoney(0);
      let completedCount = 0;

      allRows = sales
        .filter(
          (s) =>
            !searchTerm ||
            (s.invoiceNumber ?? "").toLowerCase().includes(searchTerm) ||
            (s.onlineOrder?.orderNumber ?? "").toLowerCase().includes(searchTerm) ||
            (s.customer?.name ?? "walk-in customer").toLowerCase().includes(searchTerm),
        )
        .map((s) => {
          const isOnline = Boolean(s.onlineOrder);
          if (s.status !== "CANCELLED") {
            completedCount += 1;
            completedGross = roundMoney(completedGross.plus(s.grandTotal));
            if (isOnline) {
              onlineGross = roundMoney(onlineGross.plus(s.grandTotal));
            } else {
              posGross = roundMoney(posGross.plus(s.grandTotal));
            }
          }
          return {
            date: s.saleDate.toISOString(),
            invoiceNumber: s.invoiceNumber ?? "HOLD",
            channel: isOnline ? "Online Store" : "Counter POS",
            customerName: s.customer?.name ?? (isOnline ? `Online (${s.onlineOrder!.orderNumber})` : "Walk-in Customer"),
            cashierName: s.cashier.fullName,
            taxableAmount: formatFixedMoney(s.taxableAmount),
            taxAmount: formatFixedMoney(s.taxAmount),
            grandTotal: formatFixedMoney(s.grandTotal),
            paidAmount: formatFixedMoney(s.paidAmount),
            creditAmount: formatFixedMoney(s.creditAmount),
            status: s.status,
          };
        });

      summary = [
        { label: "Active Invoices", value: String(completedCount), format: "text" },
        { label: "Counter POS Billed", value: formatFixedMoney(posGross), format: "money" },
        { label: "Online Store Billed", value: formatFixedMoney(onlineGross), format: "money" },
        { label: "Gross Billed Total", value: formatFixedMoney(completedGross), format: "money" },
      ];
      break;
    }

    case "online-sales": {
      const orders = await prisma.onlineOrder.findMany({
        where: {
          storeId,
          createdAt: { gte: startUtc, lte: endUtc },
        },
        include: {
          customerAccount: { select: { fullName: true, phone: true } },
          sale: { select: { invoiceNumber: true } },
        },
        orderBy: [{ createdAt: "desc" }],
      });

      columns = [
        { key: "date", label: "Order Date", align: "left", format: "date" },
        { key: "orderNumber", label: "Order #", align: "left", format: "text" },
        { key: "customerPhone", label: "Customer", align: "left", format: "text" },
        { key: "fulfillmentType", label: "Mode", align: "left", format: "badge" },
        { key: "deliveryFee", label: "Delivery Fee (₹)", align: "right", format: "money" },
        { key: "grandTotal", label: "Order Total (₹)", align: "right", format: "money" },
        { key: "orderStatus", label: "Order Status", align: "left", format: "badge" },
        { key: "paymentStatus", label: "Payment Status", align: "left", format: "badge" },
        { key: "invoiceNumber", label: "Linked Invoice", align: "left", format: "text" },
      ];

      let deliveredTotal = roundMoney(0);
      let deliveredCount = 0;

      allRows = orders
        .filter(
          (o) =>
            !searchTerm ||
            o.orderNumber.toLowerCase().includes(searchTerm) ||
            o.customerAccount.phone.includes(searchTerm) ||
            (o.customerAccount.fullName ?? "").toLowerCase().includes(searchTerm),
        )
        .map((o) => {
          if (o.orderStatus === "DELIVERED" && o.paymentStatus === "PAID") {
            deliveredCount += 1;
            deliveredTotal = roundMoney(deliveredTotal.plus(o.grandTotal));
          }
          return {
            date: o.createdAt.toISOString(),
            orderNumber: o.orderNumber,
            customerPhone: o.customerAccount.fullName
              ? `${o.customerAccount.fullName} (+${o.customerAccount.phone})`
              : `+${o.customerAccount.phone}`,
            fulfillmentType: o.fulfillmentType,
            deliveryFee: formatFixedMoney(o.deliveryFee),
            grandTotal: formatFixedMoney(o.grandTotal),
            orderStatus: o.orderStatus,
            paymentStatus: o.paymentStatus,
            invoiceNumber: o.sale?.invoiceNumber ?? "—",
          };
        });

      summary = [
        { label: "Online Orders", value: String(allRows.length), format: "text" },
        { label: "Delivered & Paid", value: String(deliveredCount), format: "text" },
        { label: "Delivered Revenue", value: formatFixedMoney(deliveredTotal), format: "money" },
      ];
      break;
    }

    case "purchases": {
      const purchases = await prisma.purchase.findMany({
        where: {
          storeId,
          invoiceDate: { gte: startUtc, lte: endUtc },
        },
        include: { supplier: { select: { name: true } } },
        orderBy: [{ invoiceDate: "desc" }],
      });

      columns = [
        { key: "date", label: "Invoice Date", align: "left", format: "date" },
        { key: "purchaseNumber", label: "Purchase #", align: "left", format: "text" },
        { key: "supplierName", label: "Supplier", align: "left", format: "text" },
        { key: "supplierInvoiceNo", label: "Supplier Inv #", align: "left", format: "text" },
        { key: "subtotalAmount", label: "Subtotal (₹)", align: "right", format: "money" },
        { key: "taxAmount", label: "Input GST (₹)", align: "right", format: "money" },
        { key: "freightCharges", label: "Freight (₹)", align: "right", format: "money" },
        { key: "grandTotal", label: "Grand Total (₹)", align: "right", format: "money" },
        { key: "paidAmount", label: "Paid (₹)", align: "right", format: "money" },
        { key: "balanceDue", label: "Balance Due (₹)", align: "right", format: "money" },
        { key: "status", label: "Status", align: "left", format: "badge" },
      ];

      let totalPur = roundMoney(0);
      allRows = purchases
        .filter(
          (p) =>
            !searchTerm ||
            p.purchaseNumber.toLowerCase().includes(searchTerm) ||
            p.supplier.name.toLowerCase().includes(searchTerm),
        )
        .map((p) => {
          totalPur = roundMoney(totalPur.plus(p.grandTotal));
          return {
            date: p.invoiceDate.toISOString(),
            purchaseNumber: p.purchaseNumber,
            supplierName: p.supplier.name,
            supplierInvoiceNo: p.supplierInvoiceNo ?? "—",
            subtotalAmount: formatFixedMoney(p.subtotalAmount),
            taxAmount: formatFixedMoney(p.taxAmount),
            freightCharges: formatFixedMoney(p.freightCharges),
            grandTotal: formatFixedMoney(p.grandTotal),
            paidAmount: formatFixedMoney(p.paidAmount),
            balanceDue: formatFixedMoney(p.balanceDue),
            status: p.status,
          };
        });

      summary = [
        { label: "Purchase Bills", value: String(allRows.length), format: "text" },
        { label: "Total Purchases", value: formatFixedMoney(totalPur), format: "money" },
      ];
      break;
    }

    case "expenses": {
      const expenses = await prisma.expense.findMany({
        where: {
          storeId,
          expenseDate: { gte: startUtc, lte: endUtc },
          ...(query.channel ? { paymentMethod: query.channel } : {}),
        },
        include: {
          category: { select: { name: true } },
          createdBy: { select: { fullName: true } },
        },
        orderBy: [{ expenseDate: "desc" }],
      });

      columns = [
        { key: "date", label: "Date", align: "left", format: "date" },
        { key: "expenseNumber", label: "Expense #", align: "left", format: "text" },
        { key: "category", label: "Category", align: "left", format: "text" },
        { key: "payeeName", label: "Payee", align: "left", format: "text" },
        { key: "paymentMethod", label: "Method", align: "left", format: "badge" },
        { key: "amount", label: "Amount (₹)", align: "right", format: "money" },
        { key: "status", label: "Status", align: "left", format: "badge" },
        { key: "notes", label: "Notes", align: "left", format: "text" },
      ];

      let postedSum = roundMoney(0);
      allRows = expenses
        .filter(
          (e) =>
            !searchTerm ||
            e.expenseNumber.toLowerCase().includes(searchTerm) ||
            e.category.name.toLowerCase().includes(searchTerm) ||
            (e.payeeName ?? "").toLowerCase().includes(searchTerm),
        )
        .map((e) => {
          if (e.status === "POSTED") {
            postedSum = roundMoney(postedSum.plus(e.amount));
          }
          return {
            date: e.expenseDate.toISOString(),
            expenseNumber: e.expenseNumber,
            category: e.category.name,
            payeeName: e.payeeName ?? "—",
            paymentMethod: e.paymentMethod,
            amount: formatFixedMoney(e.amount),
            status: e.status,
            notes: e.notes ?? "",
          };
        });

      summary = [
        { label: "Total Posted Expenses", value: formatFixedMoney(postedSum), format: "money" },
      ];
      break;
    }

    case "cashbook": {
      const entries = await prisma.cashbookEntry.findMany({
        where: {
          storeId,
          entryDate: { gte: startUtc, lte: endUtc },
          ...(query.channel ? { paymentChannel: query.channel } : {}),
        },
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      });

      columns = [
        { key: "date", label: "Timestamp", align: "left", format: "date" },
        { key: "paymentChannel", label: "Channel", align: "left", format: "badge" },
        { key: "direction", label: "In/Out", align: "left", format: "badge" },
        { key: "entryType", label: "Entry Type", align: "left", format: "text" },
        { key: "amount", label: "Amount (₹)", align: "right", format: "money" },
        { key: "notes", label: "Notes", align: "left", format: "text" },
        { key: "actorName", label: "Recorded By", align: "left", format: "text" },
      ];

      let totalIn = roundMoney(0);
      let totalOut = roundMoney(0);

      allRows = entries
        .filter(
          (e) =>
            !searchTerm ||
            e.entryType.toLowerCase().includes(searchTerm) ||
            (e.notes ?? "").toLowerCase().includes(searchTerm),
        )
        .map((e) => {
          if (e.direction === "IN") totalIn = roundMoney(totalIn.plus(e.amount));
          else totalOut = roundMoney(totalOut.plus(e.amount));
          return {
            date: e.entryDate.toISOString(),
            paymentChannel: e.paymentChannel,
            direction: e.direction,
            entryType: e.entryType,
            amount: formatFixedMoney(e.amount),
            notes: e.notes ?? "",
            actorName: e.actor.fullName,
          };
        });

      summary = [
        { label: "Total Inflow", value: formatFixedMoney(totalIn), format: "money" },
        { label: "Total Outflow", value: formatFixedMoney(totalOut), format: "money" },
        { label: "Net Flow", value: formatFixedMoney(roundMoney(totalIn.minus(totalOut))), format: "money" },
      ];
      break;
    }

    case "inventory-valuation": {
      const products = await prisma.product.findMany({
        where: { storeId, isActive: true },
        include: {
          category: { select: { name: true } },
          baseUnit: { select: { symbol: true } },
          inventoryBalance: true,
        },
        orderBy: [{ name: "asc" }],
      });

      columns = [
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "name", label: "Product Name", align: "left", format: "text" },
        { key: "category", label: "Category", align: "left", format: "text" },
        { key: "onHandQty", label: "On-Hand Qty", align: "right", format: "qty" },
        { key: "minStockLevel", label: "Min Stock", align: "right", format: "qty" },
        { key: "stockStatus", label: "Status", align: "left", format: "badge" },
        ...(canViewCost
          ? [
              { key: "weightedAvgCost", label: "WAC / Unit (₹)", align: "right" as const, format: "money" as const },
              { key: "inventoryAssetValue", label: "Asset Value (₹)", align: "right" as const, format: "money" as const },
            ]
          : []),
      ];

      let totalAsset = roundMoney(0);
      allRows = products
        .filter(
          (p) =>
            !searchTerm ||
            p.name.toLowerCase().includes(searchTerm) ||
            p.sku.toLowerCase().includes(searchTerm),
        )
        .map((p) => {
          const onHand = roundQty(p.inventoryBalance?.onHandQty ?? 0);
          const minStock = roundQty(p.minStockLevel);
          const assetVal = roundMoney(p.inventoryBalance?.inventoryAssetValue ?? 0);
          totalAsset = roundMoney(totalAsset.plus(assetVal));
          const stockStatus = onHand.isZero()
            ? "OUT_OF_STOCK"
            : minStock.greaterThan(0) && onHand.lessThanOrEqualTo(minStock)
              ? "LOW_STOCK"
              : "IN_STOCK";

          return {
            sku: p.sku,
            name: p.name,
            category: p.category.name,
            onHandQty: `${onHand.toFixed(3)} ${p.baseUnit.symbol}`,
            minStockLevel: `${minStock.toFixed(3)} ${p.baseUnit.symbol}`,
            stockStatus,
            ...(canViewCost
              ? {
                  weightedAvgCost: toDecimal(p.inventoryBalance?.weightedAvgCost ?? 0).toFixed(2),
                  inventoryAssetValue: formatFixedMoney(assetVal),
                }
              : {}),
          };
        });

      summary = [
        { label: "Active SKUs", value: String(allRows.length), format: "text" },
        ...(canViewCost
          ? [{ label: "Total Valuation", value: formatFixedMoney(totalAsset), format: "money" as const }]
          : []),
      ];
      break;
    }

    case "stock-movements": {
      const movements = await prisma.stockMovement.findMany({
        where: {
          storeId,
          createdAt: { gte: startUtc, lte: endUtc },
        },
        include: {
          product: { select: { name: true, sku: true, baseUnit: { select: { symbol: true } } } },
          actor: { select: { fullName: true } },
        },
        orderBy: [{ createdAt: "desc" }],
      });

      columns = [
        { key: "date", label: "Timestamp", align: "left", format: "date" },
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "productName", label: "Product", align: "left", format: "text" },
        { key: "movementType", label: "Type", align: "left", format: "badge" },
        { key: "quantityDelta", label: "Qty Delta", align: "right", format: "qty" },
        { key: "balanceAfter", label: "Balance After", align: "right", format: "qty" },
        ...(canViewCost
          ? [
              { key: "unitCost", label: "Unit Cost (₹)", align: "right" as const, format: "money" as const },
              { key: "totalCost", label: "Total Cost (₹)", align: "right" as const, format: "money" as const },
            ]
          : []),
        { key: "reason", label: "Reason", align: "left", format: "text" },
        { key: "actorName", label: "By", align: "left", format: "text" },
      ];

      allRows = movements
        .filter(
          (m) =>
            !searchTerm ||
            m.product.name.toLowerCase().includes(searchTerm) ||
            m.product.sku.toLowerCase().includes(searchTerm) ||
            m.movementType.toLowerCase().includes(searchTerm),
        )
        .map((m) => ({
          date: m.createdAt.toISOString(),
          sku: m.product.sku,
          productName: m.product.name,
          movementType: m.movementType,
          quantityDelta: `${roundQty(m.quantityDelta).toFixed(3)} ${m.product.baseUnit.symbol}`,
          balanceAfter: `${roundQty(m.balanceAfter).toFixed(3)} ${m.product.baseUnit.symbol}`,
          ...(canViewCost
            ? {
                unitCost: toDecimal(m.unitCost).toFixed(2),
                totalCost: formatFixedMoney(m.totalCost),
              }
            : {}),
          reason: m.reason,
          actorName: m.actor.fullName,
        }));

      summary = [{ label: "Movements Count", value: String(allRows.length), format: "text" }];
      break;
    }

    case "stock-adjustments": {
      const movements = await prisma.stockMovement.findMany({
        where: {
          storeId,
          createdAt: { gte: startUtc, lte: endUtc },
          movementType: {
            in: [
              "DAMAGE_WRITE_OFF",
              "EXPIRY_WRITE_OFF",
              "ADJUSTMENT_IN",
              "ADJUSTMENT_OUT",
              "STOCK_COUNT_GAIN",
              "STOCK_COUNT_LOSS",
            ],
          },
        },
        include: {
          product: { select: { name: true, sku: true, baseUnit: { select: { symbol: true } } } },
          actor: { select: { fullName: true } },
        },
        orderBy: [{ createdAt: "desc" }],
      });

      columns = [
        { key: "date", label: "Date", align: "left", format: "date" },
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "productName", label: "Product", align: "left", format: "text" },
        { key: "movementType", label: "Adjustment Type", align: "left", format: "badge" },
        { key: "quantityDelta", label: "Qty Delta", align: "right", format: "qty" },
        ...(canViewCost
          ? [{ key: "totalCost", label: "Cost Impact (₹)", align: "right" as const, format: "money" as const }]
          : []),
        { key: "reason", label: "Reason", align: "left", format: "text" },
        { key: "actorName", label: "Approved / Logged By", align: "left", format: "text" },
      ];

      let netCostImpact = roundMoney(0);
      allRows = movements
        .filter(
          (m) =>
            !searchTerm ||
            m.product.name.toLowerCase().includes(searchTerm) ||
            (m.reason ?? "").toLowerCase().includes(searchTerm),
        )
        .map((m) => {
          netCostImpact = roundMoney(netCostImpact.plus(m.totalCost));
          return {
            date: m.createdAt.toISOString(),
            sku: m.product.sku,
            productName: m.product.name,
            movementType: m.movementType,
            quantityDelta: `${roundQty(m.quantityDelta).toFixed(3)} ${m.product.baseUnit.symbol}`,
            ...(canViewCost ? { totalCost: formatFixedMoney(m.totalCost) } : {}),
            reason: m.reason,
            actorName: m.actor.fullName,
          };
        });

      summary = [
        { label: "Adjustment Entries", value: String(allRows.length), format: "text" },
        ...(canViewCost
          ? [{ label: "Net Value Impact", value: formatFixedMoney(netCostImpact), format: "money" as const }]
          : []),
      ];
      break;
    }

    case "stock-ageing": {
      const now = new Date();
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);

      const [products, recentSaleItems, recentReturnItems, lastSaleMoves] = await Promise.all([
        prisma.product.findMany({
          where: { storeId, isActive: true },
          include: {
            baseUnit: { select: { symbol: true } },
            inventoryBalance: true,
          },
          orderBy: [{ name: "asc" }],
        }),
        prisma.saleItem.groupBy({
          by: ["productId"],
          where: {
            sale: {
              storeId,
              status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
              saleDate: { gte: thirtyDaysAgo },
            },
          },
          _sum: { baseQty: true },
        }),
        prisma.salesReturnItem.groupBy({
          by: ["productId"],
          where: {
            salesReturn: {
              storeId,
              returnDate: { gte: thirtyDaysAgo },
            },
          },
          _sum: { baseQty: true },
        }),
        prisma.stockMovement.groupBy({
          by: ["productId"],
          where: { storeId, movementType: "SALE_OUT" },
          _max: { createdAt: true },
        }),
      ]);

      const soldMap = new Map(recentSaleItems.map((s) => [s.productId, roundQty(s._sum.baseQty ?? 0)]));
      const retMap = new Map(recentReturnItems.map((r) => [r.productId, roundQty(r._sum.baseQty ?? 0)]));
      const lastSoldMap = new Map(lastSaleMoves.map((m) => [m.productId, m._max.createdAt ?? null]));

      columns = [
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "name", label: "Product", align: "left", format: "text" },
        { key: "onHandQty", label: "On Hand", align: "right", format: "qty" },
        { key: "sold30d", label: "30d Net Sold", align: "right", format: "qty" },
        { key: "lastSoldDate", label: "Last Sold", align: "left", format: "text" },
        { key: "daysSinceActivity", label: "Age (Days)", align: "right", format: "text" },
        { key: "classification", label: "Velocity Class", align: "left", format: "badge" },
        ...(canViewCost
          ? [{ key: "inventoryAssetValue", label: "Stock Value (₹)", align: "right" as const, format: "money" as const }]
          : []),
      ];

      let fastCount = 0;
      let slowCount = 0;
      let deadCount = 0;

      allRows = products
        .filter(
          (p) =>
            !searchTerm ||
            p.name.toLowerCase().includes(searchTerm) ||
            p.sku.toLowerCase().includes(searchTerm),
        )
        .map((p) => {
          const onHand = roundQty(p.inventoryBalance?.onHandQty ?? 0);
          const soldRaw = soldMap.get(p.id) ?? roundQty(0);
          const retRaw = retMap.get(p.id) ?? roundQty(0);
          const netSold30d = soldRaw.minus(retRaw).isNegative()
            ? roundQty(0)
            : roundQty(soldRaw.minus(retRaw));

          const lastSoldAt = lastSoldMap.get(p.id) ?? null;
          const refDate = lastSoldAt ?? p.inventoryBalance?.lastMovementAt ?? p.createdAt;
          const daysSinceActivity = Math.max(
            0,
            Math.floor((now.getTime() - refDate.getTime()) / 86_400_000),
          );

          let classification: "FAST_MOVING" | "SLOW_MOVING" | "DEAD_STOCK";
          if (netSold30d.greaterThanOrEqualTo(5)) {
            classification = "FAST_MOVING";
            fastCount += 1;
          } else if (netSold30d.isZero() && onHand.greaterThan(0) && daysSinceActivity >= 60) {
            classification = "DEAD_STOCK";
            deadCount += 1;
          } else {
            classification = "SLOW_MOVING";
            slowCount += 1;
          }

          return {
            sku: p.sku,
            name: p.name,
            onHandQty: `${onHand.toFixed(3)} ${p.baseUnit.symbol}`,
            sold30d: `${netSold30d.toFixed(3)} ${p.baseUnit.symbol}`,
            lastSoldDate: lastSoldAt ? lastSoldAt.toISOString().slice(0, 10) : "Never Sold",
            daysSinceActivity: String(daysSinceActivity),
            classification,
            ...(canViewCost
              ? { inventoryAssetValue: formatFixedMoney(p.inventoryBalance?.inventoryAssetValue ?? 0) }
              : {}),
          };
        })
        .filter((r) => !query.classification || r.classification === query.classification);

      summary = [
        { label: "Fast Moving", value: String(fastCount), format: "text" },
        { label: "Slow Moving", value: String(slowCount), format: "text" },
        { label: "Dead Stock (60d+)", value: String(deadCount), format: "text" },
      ];
      break;
    }

    case "expiry-low-stock": {
      const todayIso = toDate;
      const expiryThreshold = new Date(Date.now() + 30 * 86_400_000);

      const [products, batches] = await Promise.all([
        prisma.product.findMany({
          where: { storeId, isActive: true, minStockLevel: { gt: 0 } },
          include: {
            baseUnit: { select: { symbol: true } },
            inventoryBalance: true,
          },
        }),
        prisma.inventoryBatch.findMany({
          where: {
            storeId,
            remainingQty: { gt: 0 },
            expiryDate: { lte: expiryThreshold },
          },
          include: { product: { select: { sku: true, name: true, baseUnit: { select: { symbol: true } } } } },
          orderBy: [{ expiryDate: "asc" }],
        }),
      ]);

      columns = [
        { key: "alertType", label: "Alert Type", align: "left", format: "badge" },
        { key: "sku", label: "SKU", align: "left", format: "text" },
        { key: "productName", label: "Product", align: "left", format: "text" },
        { key: "batchOrThreshold", label: "Batch / Min Stock", align: "left", format: "text" },
        { key: "qty", label: "Qty on Hand", align: "right", format: "qty" },
        { key: "expiryDate", label: "Expiry / Due", align: "left", format: "text" },
      ];

      const lowRows = products
        .filter((p) => {
          const onHand = toDecimal(p.inventoryBalance?.onHandQty ?? 0);
          return onHand.lessThanOrEqualTo(toDecimal(p.minStockLevel));
        })
        .map((p) => {
          const onHand = roundQty(p.inventoryBalance?.onHandQty ?? 0);
          return {
            alertType: onHand.isZero() ? "OUT_OF_STOCK" : "LOW_STOCK",
            sku: p.sku,
            productName: p.name,
            batchOrThreshold: `Min ${roundQty(p.minStockLevel).toFixed(3)} ${p.baseUnit.symbol}`,
            qty: `${onHand.toFixed(3)} ${p.baseUnit.symbol}`,
            expiryDate: "—",
          };
        });

      const batchRows = batches
        .filter((b) => b.expiryDate !== null)
        .map((b) => {
          const expIso = b.expiryDate!.toISOString().slice(0, 10);
          return {
            alertType: expIso < todayIso ? "EXPIRED_BATCH" : "EXPIRING_SOON",
            sku: b.product.sku,
            productName: b.product.name,
            batchOrThreshold: b.batchNumber,
            qty: `${roundQty(b.remainingQty).toFixed(3)} ${b.product.baseUnit.symbol}`,
            expiryDate: expIso,
          };
        });

      allRows = [...batchRows, ...lowRows].filter(
        (r) =>
          !searchTerm ||
          r.productName.toLowerCase().includes(searchTerm) ||
          r.sku.toLowerCase().includes(searchTerm) ||
          r.alertType.toLowerCase().includes(searchTerm),
      );

      summary = [
        { label: "Total Active Alerts", value: String(allRows.length), format: "text" },
        { label: "Expiring / Expired Batches", value: String(batchRows.length), format: "text" },
        { label: "Low / Out-of-Stock Items", value: String(lowRows.length), format: "text" },
      ];
      break;
    }

    case "customer-ledgers": {
      const custDir = await listCustomers(storeId, {
        search: query.search,
        isActive: "true",
        page: 1,
        pageSize: 100,
      });

      columns = [
        { key: "name", label: "Customer Name", align: "left", format: "text" },
        { key: "phone", label: "Phone", align: "left", format: "text" },
        { key: "creditLimit", label: "Credit Limit (₹)", align: "right", format: "money" },
        { key: "currentBalance", label: "Udhaar Balance (₹)", align: "right", format: "money" },
        { key: "overdueAmount", label: "Overdue (₹)", align: "right", format: "money" },
        { key: "oldestDueDate", label: "Oldest Due Date", align: "left", format: "text" },
        { key: "status", label: "Status", align: "left", format: "badge" },
      ];

      allRows = custDir.items.map((c) => ({
        name: c.name,
        phone: c.phone ?? "—",
        creditLimit: c.creditLimit ?? "No Limit",
        currentBalance: c.currentBalance,
        overdueAmount: c.overdueAmount,
        oldestDueDate: c.oldestDueDate ?? "—",
        status: c.isOverdue ? "OVERDUE" : Number(c.currentBalance) > 0 ? "OPEN_UDHAAR" : "SETTLED",
      }));

      summary = [
        { label: "Total Udhaar Receivable", value: custDir.summary.totalReceivable, format: "money" },
        { label: "Overdue Customers", value: String(custDir.summary.overdueCount), format: "text" },
      ];
      break;
    }

    case "supplier-ledgers": {
      const suppliers = await prisma.supplier.findMany({
        where: { storeId },
        include: {
          _count: { select: { purchases: true, payments: true } },
        },
        orderBy: [{ currentPayableBalance: "desc" }, { name: "asc" }],
      });

      columns = [
        { key: "name", label: "Supplier Name", align: "left", format: "text" },
        { key: "phone", label: "Phone", align: "left", format: "text" },
        { key: "gstin", label: "GSTIN", align: "left", format: "text" },
        { key: "billsCount", label: "Purchase Bills", align: "right", format: "text" },
        { key: "paymentsCount", label: "Payments Made", align: "right", format: "text" },
        { key: "currentPayableBalance", label: "Payable Balance (₹)", align: "right", format: "money" },
      ];

      let totalAp = roundMoney(0);
      allRows = suppliers
        .filter(
          (s) =>
            !searchTerm ||
            s.name.toLowerCase().includes(searchTerm) ||
            (s.gstin ?? "").toLowerCase().includes(searchTerm),
        )
        .map((s) => {
          totalAp = roundMoney(totalAp.plus(s.currentPayableBalance));
          return {
            name: s.name,
            phone: s.phone ?? "—",
            gstin: s.gstin ?? "—",
            billsCount: String(s._count.purchases),
            paymentsCount: String(s._count.payments),
            currentPayableBalance: formatFixedMoney(s.currentPayableBalance),
          };
        });

      summary = [
        { label: "Suppliers", value: String(allRows.length), format: "text" },
        { label: "Total Payables Due", value: formatFixedMoney(totalAp), format: "money" },
      ];
      break;
    }
  }

  const paged = paginateRows(allRows, query.page, query.pageSize, exportAll);

  return {
    reportType: def.type,
    title: def.title,
    description: def.description,
    supportsDateRange: def.supportsDateRange,
    period: { fromDate, toDate },
    columns,
    rows: paged.sliced,
    summary,
    meta: paged.meta,
  };
}
