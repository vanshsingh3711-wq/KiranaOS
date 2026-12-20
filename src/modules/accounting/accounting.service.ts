import type { JournalSourceType } from "@prisma/client";
import type Decimal from "decimal.js";
import type { DbTransactionClient } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  KiranaDecimal,
  roundMoney,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import { businessRuleError, validationError } from "@/shared/errors/domain-error";
import { nextDocumentNumber } from "@/modules/store/sequence";

export interface JournalLineInput {
  accountCode: string;
  debitAmount?: DecimalInput;
  creditAmount?: DecimalInput;
  memo?: string | null;
}

export interface PostJournalEntryParams {
  storeId: string;
  actorUserId: string;
  sourceType: JournalSourceType;
  sourceId: string;
  entryTag?: string;
  entryDate?: Date;
  description: string;
  lines: ReadonlyArray<JournalLineInput>;
}

export interface PostedJournalEntrySummary {
  id: string;
  entryNumber: string;
  totalDebit: string;
  totalCredit: string;
}

/**
 * Posts a balanced double-entry JournalEntry inside an active database transaction.
 * Rejects empty, single-sided-zero, dual-sided, negative, or unbalanced entries.
 */
export async function postJournalEntry(
  tx: DbTransactionClient,
  params: PostJournalEntryParams,
): Promise<PostedJournalEntrySummary> {
  if (params.lines.length < 2) {
    throw validationError("Journal entry must contain at least 2 lines");
  }

  let totalDebit = new KiranaDecimal(0);
  let totalCredit = new KiranaDecimal(0);

  const normalizedLines = params.lines.map((line, index) => {
    const debit = roundMoney(line.debitAmount ?? 0);
    const credit = roundMoney(line.creditAmount ?? 0);

    if (debit.isNegative() || credit.isNegative()) {
      throw validationError(`Journal line ${index + 1} cannot contain negative amounts`);
    }
    if (debit.greaterThan(0) && credit.greaterThan(0)) {
      throw validationError(`Journal line ${index + 1} cannot have both debit and credit > 0`);
    }
    if (debit.isZero() && credit.isZero()) {
      throw validationError(`Journal line ${index + 1} must have a non-zero debit or credit`);
    }

    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);

    return {
      accountCode: line.accountCode,
      debitAmount: debit,
      creditAmount: credit,
      memo: line.memo ?? null,
    };
  });

  const roundedDebit = roundMoney(totalDebit);
  const roundedCredit = roundMoney(totalCredit);

  if (!roundedDebit.greaterThan(0)) {
    throw validationError("Journal entry total must be greater than zero");
  }

  if (!roundedDebit.equals(roundedCredit)) {
    throw businessRuleError(
      "VALIDATION_ERROR",
      `Journal entry is unbalanced: debit ${formatFixedMoney(roundedDebit)} != credit ${formatFixedMoney(roundedCredit)}`,
    );
  }

  const uniqueCodes = Array.from(new Set(normalizedLines.map((l) => l.accountCode)));
  const accounts = await tx.account.findMany({
    where: {
      storeId: params.storeId,
      isActive: true,
      code: { in: uniqueCodes },
    },
    select: { id: true, code: true },
  });

  const accountMap = new Map(accounts.map((a) => [a.code, a.id]));
  for (const code of uniqueCodes) {
    if (!accountMap.has(code)) {
      throw businessRuleError(
        "INTERNAL_ERROR",
        `Active Chart of Accounts code "${code}" not found for store`,
      );
    }
  }

  const entryDate = params.entryDate ?? new Date();
  const entryNumber = await nextDocumentNumber(tx, params.storeId, "JOURNAL", entryDate);

  const created = await tx.journalEntry.create({
    data: {
      storeId: params.storeId,
      entryNumber,
      entryDate,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      entryTag: params.entryTag ?? "MAIN",
      description: params.description,
      actorUserId: params.actorUserId,
      lines: {
        create: normalizedLines.map((l) => {
          const accountId = accountMap.get(l.accountCode);
          if (!accountId) {
            throw businessRuleError("INTERNAL_ERROR", `Account ${l.accountCode} missing`);
          }
          return {
            accountId,
            debitAmount: l.debitAmount,
            creditAmount: l.creditAmount,
            memo: l.memo,
          };
        }),
      },
    },
    select: {
      id: true,
      entryNumber: true,
    },
  });

  return {
    id: created.id,
    entryNumber: created.entryNumber,
    totalDebit: formatFixedMoney(roundedDebit),
    totalCredit: formatFixedMoney(roundedCredit),
  };
}

/**
 * Returns the cumulative ledger balance for an account code in store currency.
 * Normal-debit accounts return (debits - credits); normal-credit accounts return (credits - debits).
 */
export async function getAccountBalance(
  tx: Pick<DbTransactionClient, "account" | "journalLine">,
  storeId: string,
  accountCode: string,
): Promise<{
  accountCode: string;
  debitTotal: Decimal;
  creditTotal: Decimal;
  netBalance: Decimal;
}> {
  const account = await tx.account.findFirst({
    where: { storeId, code: accountCode },
    select: { id: true, normalBalance: true },
  });

  if (!account) {
    throw businessRuleError("INTERNAL_ERROR", `Account code "${accountCode}" not found`);
  }

  const agg = await tx.journalLine.aggregate({
    where: {
      accountId: account.id,
      journalEntry: { storeId },
    },
    _sum: {
      debitAmount: true,
      creditAmount: true,
    },
  });

  const debitTotal = roundMoney(toDecimal(agg._sum.debitAmount ?? 0));
  const creditTotal = roundMoney(toDecimal(agg._sum.creditAmount ?? 0));
  const netBalance =
    account.normalBalance === "DEBIT"
      ? roundMoney(debitTotal.minus(creditTotal))
      : roundMoney(creditTotal.minus(debitTotal));

  return {
    accountCode,
    debitTotal,
    creditTotal,
    netBalance,
  };
}
