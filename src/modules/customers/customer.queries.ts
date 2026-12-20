import type { Prisma } from "@prisma/client";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import { notFoundError } from "@/shared/errors/domain-error";
import {
  buildCustomerUdhaarReminderText,
  computeFifoCustomerAgeing,
  escapeCsvCell,
} from "@/modules/customers/ageing";
import type {
  CustomerLedgerQuery,
  ListCustomersQuery,
} from "@/modules/customers/customer.schema";

async function computeCustomerAgeingSummary(
  storeId: string,
  customer: {
    id: string;
    currentBalance: Prisma.Decimal;
    paymentTermsDays: number;
  },
  timeZone = "Asia/Kolkata",
) {
  const entries = await prisma.customerLedgerEntry.findMany({
    where: { storeId, customerId: customer.id },
    orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      entryType: true,
      referenceId: true,
      debitAmount: true,
      creditAmount: true,
      entryDate: true,
    },
  });

  const saleIds = entries
    .filter((e) => e.entryType === "CREDIT_SALE_DEBIT")
    .map((e) => e.referenceId);

  const creditSales =
    saleIds.length > 0
      ? await prisma.sale.findMany({
          where: { id: { in: saleIds }, storeId },
          select: { id: true, dueDate: true },
        })
      : [];

  const dueMap = new Map(creditSales.map((s) => [s.id, s.dueDate]));

  let totalCredits = roundMoney(0);
  const debitItems = [];

  for (const e of entries) {
    const cr = roundMoney(e.creditAmount);
    if (cr.greaterThan(0)) {
      totalCredits = roundMoney(totalCredits.plus(cr));
    }
    const dr = roundMoney(e.debitAmount);
    if (dr.greaterThan(0)) {
      if (e.entryType === "PAYMENT_REVERSAL_DEBIT") {
        // Reversing a payment restores original unpaid invoices/due-dates
        totalCredits = roundMoney(totalCredits.minus(dr));
      } else {
        debitItems.push({
          id: e.id,
          amount: dr,
          entryDate: e.entryDate,
          dueDate: e.entryType === "CREDIT_SALE_DEBIT" ? (dueMap.get(e.referenceId) ?? null) : null,
        });
      }
    }
  }

  return computeFifoCustomerAgeing({
    currentBalance: customer.currentBalance,
    totalCredits,
    debitItemsChronological: debitItems,
    defaultPaymentTermsDays: customer.paymentTermsDays,
    timeZone,
  });
}

export async function listCustomers(storeId: string, query: ListCustomersQuery) {
  const search = query.search?.trim();

  const where: Prisma.CustomerWhereInput = {
    storeId,
    ...(query.isActive === "all" ? {} : { isActive: query.isActive === "true" }),
    ...(query.hasBalance === "true"
      ? { currentBalance: { gt: 0 } }
      : query.hasBalance === "false"
        ? { currentBalance: { lte: 0 } }
        : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { phone: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [store, rows, totalReceivableAgg] = await Promise.all([
    prisma.store.findUnique({ where: { id: storeId }, select: { timezone: true } }),
    prisma.customer.findMany({
      where,
      orderBy: [{ currentBalance: "desc" }, { name: "asc" }],
    }),
    prisma.customer.aggregate({
      where: { storeId, isActive: true },
      _sum: { currentBalance: true },
    }),
  ]);

  const tz = store?.timezone ?? "Asia/Kolkata";

  // Compute accurate overdue status for rows with balance > 0
  const enriched = await Promise.all(
    rows.map(async (c) => {
      const bal = roundMoney(c.currentBalance);
      const ageing = bal.greaterThan(0)
        ? await computeCustomerAgeingSummary(storeId, c, tz)
        : null;
      return {
        id: c.id,
        name: c.name,
        phone: c.phone,
        gstin: c.gstin,
        creditLimit: c.creditLimit !== null ? formatFixedMoney(c.creditLimit) : null,
        paymentTermsDays: c.paymentTermsDays,
        currentBalance: formatFixedMoney(bal),
        overdueAmount: ageing?.overdueTotal ?? "0.00",
        isOverdue: ageing?.isOverdue ?? false,
        oldestDueDate: ageing?.oldestDueDate ?? null,
        isActive: c.isActive,
      };
    }),
  );

  const overdueCount = enriched.filter((c) => c.isOverdue).length;
  const filtered =
    query.overdueOnly === "true"
      ? enriched.filter((c) => c.isOverdue)
      : query.overdueOnly === "false"
        ? enriched.filter((c) => !c.isOverdue)
        : enriched;

  const total = filtered.length;
  const skip = (query.page - 1) * query.pageSize;
  const items = filtered.slice(skip, skip + query.pageSize);

  return {
    items,
    summary: {
      totalReceivable: formatFixedMoney(totalReceivableAgg._sum.currentBalance ?? 0),
      overdueCount,
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getCustomerById(storeId: string, customerId: string) {
  const [store, customer] = await Promise.all([
    prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { name: true, timezone: true },
    }),
    prisma.customer.findFirst({
      where: { id: customerId, storeId },
    }),
  ]);

  if (!customer) {
    throw notFoundError("Customer not found");
  }

  const [ageing, recentPayments, creditSales] = await Promise.all([
    computeCustomerAgeingSummary(storeId, customer, store.timezone),
    prisma.customerPayment.findMany({
      where: { storeId, customerId },
      orderBy: [{ receivedDate: "desc" }],
      take: 20,
      select: {
        id: true,
        receiptNumber: true,
        amount: true,
        paymentMethod: true,
        status: true,
        referenceNumber: true,
        receivedDate: true,
        notes: true,
      },
    }),
    prisma.sale.findMany({
      where: {
        storeId,
        customerId,
        creditAmount: { gt: 0 },
        status: { not: "CANCELLED" },
      },
      orderBy: [{ saleDate: "desc" }],
      take: 20,
      select: {
        id: true,
        invoiceNumber: true,
        saleDate: true,
        dueDate: true,
        grandTotal: true,
        creditAmount: true,
        status: true,
      },
    }),
  ]);

  const reminderText = buildCustomerUdhaarReminderText({
    storeName: store.name,
    customerName: customer.name,
    balanceAmount: formatFixedMoney(customer.currentBalance),
    overdueAmount: ageing.overdueTotal,
  });

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    gstin: customer.gstin,
    creditLimit: customer.creditLimit !== null ? formatFixedMoney(customer.creditLimit) : null,
    paymentTermsDays: customer.paymentTermsDays,
    currentBalance: formatFixedMoney(customer.currentBalance),
    notes: customer.notes,
    passbookToken: customer.passbookToken,
    passbookEnabled: customer.passbookEnabled,
    isActive: customer.isActive,
    createdAt: customer.createdAt.toISOString(),
    ageing,
    reminderText,
    recentPayments: recentPayments.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      amount: formatFixedMoney(p.amount),
      paymentMethod: p.paymentMethod,
      status: p.status,
      referenceNumber: p.referenceNumber,
      receivedDate: p.receivedDate.toISOString(),
      notes: p.notes,
    })),
    recentCreditSales: creditSales.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      saleDate: s.saleDate.toISOString(),
      dueDate: s.dueDate ? s.dueDate.toISOString().slice(0, 10) : null,
      grandTotal: formatFixedMoney(s.grandTotal),
      creditAmount: formatFixedMoney(s.creditAmount),
      status: s.status,
    })),
  };
}

export async function listCustomerLedger(
  storeId: string,
  customerId: string,
  query: CustomerLedgerQuery,
) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, storeId },
    select: { id: true, name: true },
  });

  if (!customer) {
    throw notFoundError("Customer not found");
  }

  const entryDateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    entryDateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    entryDateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where: Prisma.CustomerLedgerEntryWhereInput = {
    storeId,
    customerId,
    ...(entryDateFilter.gte || entryDateFilter.lte ? { entryDate: entryDateFilter } : {}),
  };

  if (query.format === "csv") {
    const allRows = await prisma.customerLedgerEntry.findMany({
      where,
      include: { actor: { select: { fullName: true } } },
      orderBy: [{ entryDate: "asc" }, { createdAt: "asc" }],
    });

    const header = ["Date", "Entry Type", "Reference", "Debit (₹)", "Credit (₹)", "Balance (₹)", "Notes", "Recorded By"]
      .map(escapeCsvCell)
      .join(",");

    const lines = allRows.map((r) =>
      [
        r.entryDate.toISOString(),
        r.entryType,
        r.referenceType,
        formatFixedMoney(r.debitAmount),
        formatFixedMoney(r.creditAmount),
        formatFixedMoney(r.balanceAfter),
        r.notes ?? "",
        r.actor.fullName,
      ]
        .map(escapeCsvCell)
        .join(","),
    );

    return {
      csv: `\uFEFF${[header, ...lines].join("\r\n")}`,
      customerName: customer.name,
      items: [],
      meta: { page: 1, pageSize: allRows.length, total: allRows.length, totalPages: 1 },
    };
  }

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.customerLedgerEntry.count({ where }),
    prisma.customerLedgerEntry.findMany({
      where,
      include: { actor: { select: { fullName: true } } },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  const paymentIds = rows
    .filter((r) => r.referenceType === "PAYMENT")
    .map((r) => r.referenceId);
  const paymentRows =
    paymentIds.length > 0
      ? await prisma.customerPayment.findMany({
          where: { id: { in: paymentIds }, storeId },
          select: { id: true, status: true },
        })
      : [];
  const paymentStatusMap = new Map(paymentRows.map((p) => [p.id, p.status]));

  return {
    items: rows.map((r) => ({
      id: r.id,
      entryType: r.entryType,
      referenceType: r.referenceType,
      referenceId: r.referenceId,
      debitAmount: formatFixedMoney(r.debitAmount),
      creditAmount: formatFixedMoney(r.creditAmount),
      balanceAfter: formatFixedMoney(r.balanceAfter),
      entryDate: r.entryDate.toISOString(),
      notes: r.notes,
      actorName: r.actor.fullName,
      isDebit: toDecimal(r.debitAmount).greaterThan(0),
      paymentStatus:
        r.referenceType === "PAYMENT" ? (paymentStatusMap.get(r.referenceId) ?? null) : null,
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}
