import type {
  Prisma,
  SupplierLedgerEntryType,
  SupplierLedgerReferenceType,
} from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  roundMoney,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import { conflictError, notFoundError } from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import type {
  CreateSupplierInput,
  ListSuppliersQuery,
  SupplierLedgerQuery,
  UpdateSupplierInput,
} from "@/modules/suppliers/supplier.schema";

interface LockedSupplierRow {
  id: string;
  name: string;
  currentPayableBalance: Decimal.Value;
  defaultPaymentTermsDays: number;
  isActive: boolean;
}

function isUniqueError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

/**
 * Acquires an exclusive row lock (`FOR UPDATE`) on a Supplier record inside a transaction.
 */
export async function lockSupplierRow(
  tx: DbTransactionClient,
  storeId: string,
  supplierId: string,
): Promise<{
  id: string;
  name: string;
  currentPayableBalance: Decimal;
  defaultPaymentTermsDays: number;
  isActive: boolean;
}> {
  const rows = await tx.$queryRaw<LockedSupplierRow[]>`
    SELECT "id", "name", "currentPayableBalance", "defaultPaymentTermsDays", "isActive"
    FROM "Supplier"
    WHERE "id" = ${supplierId}::uuid
      AND "storeId" = ${storeId}::uuid
    FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw notFoundError("Supplier not found in this store");
  }

  return {
    id: row.id,
    name: row.name,
    currentPayableBalance: roundMoney(row.currentPayableBalance),
    defaultPaymentTermsDays: row.defaultPaymentTermsDays,
    isActive: row.isActive,
  };
}

/**
 * Appends an immutable SupplierLedgerEntry and updates `Supplier.currentPayableBalance` atomically.
 * Credits increase payable; Debits reduce payable.
 */
export async function appendSupplierLedgerAndUpdateBalance(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    supplierId: string;
    entryType: SupplierLedgerEntryType;
    referenceType: SupplierLedgerReferenceType;
    referenceId: string;
    debitAmount?: DecimalInput;
    creditAmount?: DecimalInput;
    entryDate?: Date;
    notes?: string | null;
    actorUserId: string;
  },
) {
  const locked = await lockSupplierRow(tx, params.storeId, params.supplierId);
  const debit = roundMoney(params.debitAmount ?? 0);
  const credit = roundMoney(params.creditAmount ?? 0);
  const nextBalance = roundMoney(locked.currentPayableBalance.plus(credit).minus(debit));

  const entry = await tx.supplierLedgerEntry.create({
    data: {
      storeId: params.storeId,
      supplierId: params.supplierId,
      entryType: params.entryType,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      debitAmount: debit,
      creditAmount: credit,
      balanceAfter: nextBalance,
      entryDate: params.entryDate ?? new Date(),
      notes: params.notes?.trim() || null,
      actorUserId: params.actorUserId,
    },
  });

  await tx.supplier.update({
    where: { id: params.supplierId },
    data: { currentPayableBalance: nextBalance },
  });

  return {
    entry,
    balanceBefore: locked.currentPayableBalance,
    balanceAfter: nextBalance,
  };
}

export async function createSupplier(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateSupplierInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  try {
    return await prisma.$transaction(async (tx) => {
      return withIdempotency(tx, {
        storeId,
        key: idempotencyKey,
        endpoint: "POST:/api/v1/suppliers",
        payload: input,
        statusCode: 201,
        execute: async () => {
          const openingBal = roundMoney(input.openingBalance);

          const created = await tx.supplier.create({
            data: {
              storeId,
              name: input.name,
              contactPerson: input.contactPerson,
              phone: input.phone,
              email: input.email ?? null,
              address: input.address,
              gstin: input.gstin,
              defaultPaymentTermsDays: input.defaultPaymentTermsDays,
              currentPayableBalance: 0,
              notes: input.notes,
              isActive: input.isActive,
            },
          });

          let journalEntryNumber: string | null = null;

          if (openingBal.greaterThan(0)) {
            await appendSupplierLedgerAndUpdateBalance(tx, {
              storeId,
              supplierId: created.id,
              entryType: "OPENING_BALANCE_CREDIT",
              referenceType: "OPENING",
              referenceId: created.id,
              creditAmount: openingBal,
              notes: "Opening supplier payable balance",
              actorUserId,
            });

            const jrn = await postJournalEntry(tx, {
              storeId,
              actorUserId,
              sourceType: "OPENING_BALANCE",
              sourceId: created.id,
              description: `Opening payable balance: ${created.name}`,
              lines: [
                {
                  accountCode: "3000",
                  debitAmount: openingBal,
                  memo: `Opening payable equity offset - ${created.name}`,
                },
                {
                  accountCode: "2000",
                  creditAmount: openingBal,
                  memo: `Opening payable - ${created.name}`,
                },
              ],
            });
            journalEntryNumber = jrn.entryNumber;
          }

          return {
            id: created.id,
            name: created.name,
            contactPerson: created.contactPerson,
            phone: created.phone,
            email: created.email,
            address: created.address,
            gstin: created.gstin,
            defaultPaymentTermsDays: created.defaultPaymentTermsDays,
            currentPayableBalance: formatFixedMoney(openingBal),
            notes: created.notes,
            isActive: created.isActive,
            journalEntryNumber,
            createdAt: created.createdAt.toISOString(),
          };
        },
      });
    });
  } catch (err) {
    if (isUniqueError(err)) {
      throw conflictError(
        "CONFLICT",
        "A supplier with this phone number or GSTIN already exists in this store",
      );
    }
    throw err;
  }
}

export async function updateSupplier(params: {
  storeId: string;
  supplierId: string;
  input: UpdateSupplierInput;
}) {
  const { storeId, supplierId, input } = params;

  const existing = await prisma.supplier.findFirst({
    where: { id: supplierId, storeId },
    select: { id: true },
  });

  if (!existing) {
    throw notFoundError("Supplier not found");
  }

  try {
    const updated = await prisma.supplier.update({
      where: { id: supplierId },
      data: {
        name: input.name,
        contactPerson: input.contactPerson,
        phone: input.phone,
        email: input.email ?? null,
        address: input.address,
        gstin: input.gstin,
        defaultPaymentTermsDays: input.defaultPaymentTermsDays,
        notes: input.notes,
        isActive: input.isActive,
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      contactPerson: updated.contactPerson,
      phone: updated.phone,
      email: updated.email,
      address: updated.address,
      gstin: updated.gstin,
      defaultPaymentTermsDays: updated.defaultPaymentTermsDays,
      currentPayableBalance: formatFixedMoney(updated.currentPayableBalance),
      notes: updated.notes,
      isActive: updated.isActive,
      updatedAt: updated.updatedAt.toISOString(),
    };
  } catch (err) {
    if (isUniqueError(err)) {
      throw conflictError(
        "CONFLICT",
        "A supplier with this phone number or GSTIN already exists in this store",
      );
    }
    throw err;
  }
}

export async function listSuppliers(storeId: string, query: ListSuppliersQuery) {
  const search = query.search?.trim();

  const where: Prisma.SupplierWhereInput = {
    storeId,
    ...(query.isActive === "all" ? {} : { isActive: query.isActive === "true" }),
    ...(query.hasBalance === "true"
      ? { currentPayableBalance: { gt: 0 } }
      : query.hasBalance === "false"
        ? { currentPayableBalance: { lte: 0 } }
        : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { contactPerson: { contains: search, mode: "insensitive" } },
            { phone: { contains: search, mode: "insensitive" } },
            { gstin: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows, totalPayableAgg] = await Promise.all([
    prisma.supplier.count({ where }),
    prisma.supplier.findMany({
      where,
      orderBy: [{ name: "asc" }],
      skip,
      take: query.pageSize,
    }),
    prisma.supplier.aggregate({
      where: { storeId, isActive: true },
      _sum: { currentPayableBalance: true },
    }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      contactPerson: r.contactPerson,
      phone: r.phone,
      email: r.email,
      address: r.address,
      gstin: r.gstin,
      defaultPaymentTermsDays: r.defaultPaymentTermsDays,
      currentPayableBalance: formatFixedMoney(r.currentPayableBalance),
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
    })),
    summary: {
      totalPayable: formatFixedMoney(totalPayableAgg._sum.currentPayableBalance ?? 0),
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getSupplierById(storeId: string, supplierId: string) {
  const supplier = await prisma.supplier.findFirst({
    where: { id: supplierId, storeId },
  });

  if (!supplier) {
    throw notFoundError("Supplier not found");
  }

  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const todayUtc = new Date(`${todayIso}T00:00:00.000Z`);

  const [openPurchases, overduePurchases] = await Promise.all([
    prisma.purchase.findMany({
      where: {
        storeId,
        supplierId,
        balanceDue: { gt: 0 },
        status: { not: "VOIDED" },
      },
      select: {
        id: true,
        purchaseNumber: true,
        supplierInvoiceNo: true,
        invoiceDate: true,
        dueDate: true,
        grandTotal: true,
        paidAmount: true,
        balanceDue: true,
        status: true,
      },
      orderBy: [{ invoiceDate: "desc" }],
      take: 25,
    }),
    prisma.purchase.aggregate({
      where: {
        storeId,
        supplierId,
        balanceDue: { gt: 0 },
        status: { not: "VOIDED" },
        dueDate: { lt: todayUtc },
      },
      _sum: { balanceDue: true },
      _count: true,
    }),
  ]);

  return {
    id: supplier.id,
    name: supplier.name,
    contactPerson: supplier.contactPerson,
    phone: supplier.phone,
    email: supplier.email,
    address: supplier.address,
    gstin: supplier.gstin,
    defaultPaymentTermsDays: supplier.defaultPaymentTermsDays,
    currentPayableBalance: formatFixedMoney(supplier.currentPayableBalance),
    overdueBalance: formatFixedMoney(overduePurchases._sum.balanceDue ?? 0),
    overdueInvoiceCount: overduePurchases._count,
    notes: supplier.notes,
    isActive: supplier.isActive,
    openInvoices: openPurchases.map((p) => ({
      id: p.id,
      purchaseNumber: p.purchaseNumber,
      supplierInvoiceNo: p.supplierInvoiceNo,
      invoiceDate: p.invoiceDate.toISOString(),
      dueDate: p.dueDate ? p.dueDate.toISOString().slice(0, 10) : null,
      grandTotal: formatFixedMoney(p.grandTotal),
      paidAmount: formatFixedMoney(p.paidAmount),
      balanceDue: formatFixedMoney(p.balanceDue),
      status: p.status,
      isOverdue: p.dueDate !== null && p.dueDate < todayUtc && toDecimal(p.balanceDue).greaterThan(0),
    })),
    createdAt: supplier.createdAt.toISOString(),
  };
}

export async function listSupplierLedger(
  storeId: string,
  supplierId: string,
  query: SupplierLedgerQuery,
) {
  const exists = await prisma.supplier.findFirst({
    where: { id: supplierId, storeId },
    select: { id: true },
  });

  if (!exists) {
    throw notFoundError("Supplier not found");
  }

  const entryDateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    entryDateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    entryDateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where: Prisma.SupplierLedgerEntryWhereInput = {
    storeId,
    supplierId,
    ...(entryDateFilter.gte || entryDateFilter.lte ? { entryDate: entryDateFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.supplierLedgerEntry.count({ where }),
    prisma.supplierLedgerEntry.findMany({
      where,
      include: {
        actor: { select: { fullName: true } },
      },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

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
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}
