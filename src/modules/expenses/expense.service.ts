import type { Prisma } from "@prisma/client";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import {
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { mapChannelToGlAccountCode, recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import {
  type CreateExpenseCategoryInput,
  type CreateExpenseInput,
  type ListExpensesQuery,
  validateAttachmentRef,
} from "@/modules/expenses/expense.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";

export async function listExpenseCategories(storeId: string) {
  const rows = await prisma.expenseCategory.findMany({
    where: { storeId, isActive: true },
    include: { account: { select: { code: true, name: true } } },
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
  });

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    accountCode: r.account.code,
    accountName: r.account.name,
    isSystem: r.isSystem,
  }));
}

export async function createExpenseCategory(params: {
  storeId: string;
  input: CreateExpenseCategoryInput;
}) {
  const { storeId, input } = params;

  const account = await prisma.account.findFirst({
    where: {
      storeId,
      code: input.accountCode,
      accountType: "EXPENSE",
      isActive: true,
    },
    select: { id: true, code: true, name: true },
  });

  if (!account) {
    throw validationError(`Expense GL account "${input.accountCode}" was not found`);
  }

  const derivedCode =
    input.code ??
    input.name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/(^_|_$)/g, "")
      .slice(0, 32);

  if (derivedCode.length < 2) {
    throw validationError("Unable to derive valid category code from name");
  }

  try {
    const created = await prisma.expenseCategory.create({
      data: {
        storeId,
        code: derivedCode,
        name: input.name,
        accountId: account.id,
        isSystem: false,
        isActive: true,
      },
      include: { account: { select: { code: true, name: true } } },
    });

    return {
      id: created.id,
      code: created.code,
      name: created.name,
      accountCode: created.account.code,
      accountName: created.account.name,
      isSystem: created.isSystem,
    };
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw conflictError("CONFLICT", `Expense category code "${derivedCode}" already exists`);
    }
    throw err;
  }
}

export async function createExpense(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateExpenseInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;
  const validatedAttachment = validateAttachmentRef(input.attachmentUrl);

  const expenseDate = input.expenseDate ? new Date(input.expenseDate) : new Date();
  if (Number.isNaN(expenseDate.getTime())) {
    throw validationError("Invalid expenseDate");
  }

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/expenses",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const category = await tx.expenseCategory.findFirst({
          where: { id: input.categoryId, storeId, isActive: true },
          include: { account: { select: { code: true, name: true } } },
        });
        if (!category) {
          throw notFoundError("Active expense category not found");
        }

        const amount = roundMoney(input.amount);
        const expenseNumber = await nextDocumentNumber(tx, storeId, "EXPENSE", expenseDate);

        const created = await tx.expense.create({
          data: {
            storeId,
            expenseNumber,
            categoryId: category.id,
            amount,
            paymentMethod: input.paymentMethod,
            referenceNumber: input.referenceNumber?.trim() || null,
            payeeName: input.payeeName?.trim() || null,
            expenseDate,
            notes: input.notes?.trim() || null,
            attachmentUrl: validatedAttachment,
            status: "POSTED",
            createdByUserId: actorUserId,
          },
        });

        await recordCashbookEntry(tx, {
          storeId,
          paymentChannel: input.paymentMethod,
          direction: "OUT",
          entryType: "EXPENSE",
          amount,
          referenceType: "EXPENSE",
          referenceId: created.id,
          entryDate: expenseDate,
          actorUserId,
          notes: `${category.name}${created.payeeName ? ` — ${created.payeeName}` : ""} (${expenseNumber})`,
        });

        const cashAccountCode = mapChannelToGlAccountCode(input.paymentMethod);
        const journal = await postJournalEntry(tx, {
          storeId,
          actorUserId,
          sourceType: "EXPENSE",
          sourceId: created.id,
          entryDate: expenseDate,
          description: `Expense ${expenseNumber}: ${category.name}`,
          lines: [
            {
              accountCode: category.account.code,
              debitAmount: amount,
              memo: `${expenseNumber} ${category.name}`,
            },
            {
              accountCode: cashAccountCode,
              creditAmount: amount,
              memo: `${expenseNumber} ${input.paymentMethod} payment`,
            },
          ],
        });

        return {
          id: created.id,
          expenseNumber: created.expenseNumber,
          categoryId: category.id,
          categoryName: category.name,
          amount: formatFixedMoney(amount),
          paymentMethod: created.paymentMethod,
          payeeName: created.payeeName,
          expenseDate: created.expenseDate.toISOString(),
          status: created.status,
          attachmentUrl: created.attachmentUrl,
          journalEntryNumber: journal.entryNumber,
        };
      },
    });
  });
}

export async function voidExpense(params: {
  storeId: string;
  expenseId: string;
  actorUserId: string;
  idempotencyKey: string;
  reason: string;
  ipAddress?: string | null;
}) {
  const { storeId, expenseId, actorUserId, idempotencyKey, reason, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/expenses/${expenseId}/void`,
      payload: { expenseId, reason },
      statusCode: 200,
      execute: async () => {
        const lockedRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT "id", "status" FROM "Expense"
          WHERE "id" = ${expenseId}::uuid AND "storeId" = ${storeId}::uuid
          FOR UPDATE
        `;
        const locked = lockedRows[0];
        if (!locked) {
          throw notFoundError("Expense record not found");
        }
        if (locked.status === "VOIDED") {
          throw conflictError("CONFLICT", "Expense is already voided");
        }

        const expense = await tx.expense.findUniqueOrThrow({
          where: { id: expenseId },
          include: {
            category: { include: { account: { select: { code: true } } } },
          },
        });

        const voidedAt = new Date();
        const amount = roundMoney(expense.amount);

        await tx.expense.update({
          where: { id: expense.id },
          data: {
            status: "VOIDED",
            voidReason: reason,
            voidedByUserId: actorUserId,
            voidedAt,
          },
        });

        await recordCashbookEntry(tx, {
          storeId,
          paymentChannel: expense.paymentMethod,
          direction: "IN",
          entryType: "EXPENSE_VOID",
          amount,
          referenceType: "EXPENSE",
          referenceId: expense.id,
          entryDate: voidedAt,
          actorUserId,
          notes: `Voided expense ${expense.expenseNumber}: ${reason}`,
        });

        const cashAccountCode = mapChannelToGlAccountCode(expense.paymentMethod);
        const journal = await postJournalEntry(tx, {
          storeId,
          actorUserId,
          sourceType: "EXPENSE_VOID",
          sourceId: expense.id,
          entryDate: voidedAt,
          description: `Void expense ${expense.expenseNumber}`,
          lines: [
            {
              accountCode: cashAccountCode,
              debitAmount: amount,
              memo: `Void ${expense.expenseNumber} ${expense.paymentMethod} refund`,
            },
            {
              accountCode: expense.category.account.code,
              creditAmount: amount,
              memo: `Void ${expense.expenseNumber} ${expense.category.name} reversal`,
            },
          ],
        });

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "EXPENSE_VOIDED",
          entityType: "Expense",
          entityId: expense.id,
          beforeJson: {
            expenseNumber: expense.expenseNumber,
            amount: formatFixedMoney(amount),
            status: "POSTED",
          },
          afterJson: {
            status: "VOIDED",
            journalEntryNumber: journal.entryNumber,
          },
          reason,
          ipAddress: ipAddress ?? null,
        });

        return {
          id: expense.id,
          expenseNumber: expense.expenseNumber,
          status: "VOIDED" as const,
          voidedAt: voidedAt.toISOString(),
          journalEntryNumber: journal.entryNumber,
        };
      },
    });
  });
}

export async function listExpenses(storeId: string, query: ListExpensesQuery) {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    dateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    dateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where: Prisma.ExpenseWhereInput = {
    storeId,
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
    ...(query.status !== "all" ? { status: query.status } : {}),
    ...(dateFilter.gte || dateFilter.lte ? { expenseDate: dateFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows, postedAgg] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.findMany({
      where,
      include: {
        category: { select: { id: true, name: true, code: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
    prisma.expense.findMany({
      where: { ...where, status: "POSTED" },
      include: { category: { select: { id: true, name: true } } },
    }),
  ]);

  let totalPostedAmount = roundMoney(0);
  const byCategoryMap = new Map<string, { categoryId: string; categoryName: string; total: number }>();

  for (const r of postedAgg) {
    const amt = roundMoney(r.amount);
    totalPostedAmount = roundMoney(totalPostedAmount.plus(amt));
    const prev = byCategoryMap.get(r.categoryId) ?? {
      categoryId: r.categoryId,
      categoryName: r.category.name,
      total: 0,
    };
    prev.total = Number(roundMoney(toDecimal(prev.total).plus(amt)).toFixed(2));
    byCategoryMap.set(r.categoryId, prev);
  }

  return {
    items: rows.map((r) => ({
      id: r.id,
      expenseNumber: r.expenseNumber,
      category: r.category,
      amount: formatFixedMoney(r.amount),
      paymentMethod: r.paymentMethod,
      referenceNumber: r.referenceNumber,
      payeeName: r.payeeName,
      expenseDate: r.expenseDate.toISOString(),
      notes: r.notes,
      attachmentUrl: r.attachmentUrl,
      status: r.status,
      voidReason: r.voidReason,
      createdByName: r.createdBy.fullName,
    })),
    summary: {
      totalPostedAmount: formatFixedMoney(totalPostedAmount),
      byCategory: Array.from(byCategoryMap.values())
        .sort((a, b) => b.total - a.total)
        .map((c) => ({ ...c, total: c.total.toFixed(2) })),
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}
