import { randomBytes } from "node:crypto";
import type {
  CustomerLedgerEntryType,
  CustomerLedgerReferenceType,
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
import { getAccountBalance, postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import type {
  CreateCustomerInput,
  UpdateCustomerInput,
} from "@/modules/customers/customer.schema";

interface LockedCustomerRow {
  id: string;
  name: string;
  creditLimit: Decimal.Value | null;
  paymentTermsDays: number;
  currentBalance: Decimal.Value;
  isActive: boolean;
}

function generatePassbookToken(): string {
  return randomBytes(24).toString("base64url");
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
 * Acquires an exclusive row lock (`FOR UPDATE`) on a Customer record inside a transaction.
 */
export async function lockCustomerRow(
  tx: DbTransactionClient,
  storeId: string,
  customerId: string,
): Promise<{
  id: string;
  name: string;
  creditLimit: Decimal | null;
  paymentTermsDays: number;
  currentBalance: Decimal;
  isActive: boolean;
}> {
  const rows = await tx.$queryRaw<LockedCustomerRow[]>`
    SELECT "id", "name", "creditLimit", "paymentTermsDays", "currentBalance", "isActive"
    FROM "Customer"
    WHERE "id" = ${customerId}::uuid
      AND "storeId" = ${storeId}::uuid
    FOR UPDATE
  `;

  const row = rows[0];
  if (!row) {
    throw notFoundError("Customer not found in this store");
  }

  return {
    id: row.id,
    name: row.name,
    creditLimit: row.creditLimit !== null ? roundMoney(row.creditLimit) : null,
    paymentTermsDays: row.paymentTermsDays,
    currentBalance: roundMoney(row.currentBalance),
    isActive: row.isActive,
  };
}

/**
 * Appends an immutable CustomerLedgerEntry and updates `Customer.currentBalance` atomically.
 * Debits increase customer receivable balance; Credits reduce balance.
 */
export async function appendCustomerLedgerAndUpdateBalance(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    customerId: string;
    entryType: CustomerLedgerEntryType;
    referenceType: CustomerLedgerReferenceType;
    referenceId: string;
    debitAmount?: DecimalInput;
    creditAmount?: DecimalInput;
    entryDate?: Date;
    notes?: string | null;
    actorUserId: string;
  },
) {
  const locked = await lockCustomerRow(tx, params.storeId, params.customerId);
  const debit = roundMoney(params.debitAmount ?? 0);
  const credit = roundMoney(params.creditAmount ?? 0);
  const nextBalance = roundMoney(locked.currentBalance.plus(debit).minus(credit));

  const entry = await tx.customerLedgerEntry.create({
    data: {
      storeId: params.storeId,
      customerId: params.customerId,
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

  await tx.customer.update({
    where: { id: params.customerId },
    data: { currentBalance: nextBalance },
  });

  return {
    entry,
    balanceBefore: locked.currentBalance,
    balanceAfter: nextBalance,
  };
}

export async function createCustomer(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateCustomerInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  try {
    return await prisma.$transaction(async (tx) => {
      return withIdempotency(tx, {
        storeId,
        key: idempotencyKey,
        endpoint: "POST:/api/v1/customers",
        payload: input,
        statusCode: 201,
        execute: async () => {
          const openingBal = roundMoney(input.openingBalance);
          const creditLimit = input.creditLimit !== null ? roundMoney(input.creditLimit) : null;

          const created = await tx.customer.create({
            data: {
              storeId,
              name: input.name,
              phone: input.phone,
              address: input.address,
              gstin: input.gstin,
              creditLimit,
              paymentTermsDays: input.paymentTermsDays,
              currentBalance: 0,
              notes: input.notes,
              passbookToken: generatePassbookToken(),
              passbookEnabled: true,
              isActive: input.isActive,
            },
          });

          let journalEntryNumber: string | null = null;
          if (openingBal.greaterThan(0)) {
            await appendCustomerLedgerAndUpdateBalance(tx, {
              storeId,
              customerId: created.id,
              entryType: "OPENING_BALANCE_DEBIT",
              referenceType: "OPENING",
              referenceId: created.id,
              debitAmount: openingBal,
              notes: "Opening customer Udhaar balance",
              actorUserId,
            });

            const jrn = await postJournalEntry(tx, {
              storeId,
              actorUserId,
              sourceType: "OPENING_BALANCE",
              sourceId: created.id,
              description: `Opening customer receivable: ${created.name}`,
              lines: [
                {
                  accountCode: "1200",
                  debitAmount: openingBal,
                  memo: `Opening Udhaar - ${created.name}`,
                },
                {
                  accountCode: "3000",
                  creditAmount: openingBal,
                  memo: `Opening receivable equity offset - ${created.name}`,
                },
              ],
            });
            journalEntryNumber = jrn.entryNumber;
          }

          return {
            id: created.id,
            name: created.name,
            phone: created.phone,
            address: created.address,
            gstin: created.gstin,
            creditLimit: creditLimit !== null ? formatFixedMoney(creditLimit) : null,
            paymentTermsDays: created.paymentTermsDays,
            currentBalance: formatFixedMoney(openingBal),
            passbookToken: created.passbookToken,
            passbookEnabled: created.passbookEnabled,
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
        "A customer with this phone number already exists in this store",
      );
    }
    throw err;
  }
}

export async function updateCustomer(params: {
  storeId: string;
  customerId: string;
  actorUserId: string;
  input: UpdateCustomerInput;
  ipAddress?: string | null;
}) {
  const { storeId, customerId, actorUserId, input, ipAddress } = params;

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findFirst({
        where: { id: customerId, storeId },
      });
      if (!existing) {
        throw notFoundError("Customer not found");
      }

      const nextLimit = input.creditLimit !== null ? roundMoney(input.creditLimit) : null;
      const prevLimitStr =
        existing.creditLimit !== null ? formatFixedMoney(existing.creditLimit) : null;
      const nextLimitStr = nextLimit !== null ? formatFixedMoney(nextLimit) : null;

      const updated = await tx.customer.update({
        where: { id: customerId },
        data: {
          name: input.name,
          phone: input.phone,
          address: input.address,
          gstin: input.gstin,
          creditLimit: nextLimit,
          paymentTermsDays: input.paymentTermsDays,
          notes: input.notes,
          isActive: input.isActive,
        },
      });

      if (prevLimitStr !== nextLimitStr) {
        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "CREDIT_LIMIT_CHANGED",
          entityType: "Customer",
          entityId: customerId,
          beforeJson: { creditLimit: prevLimitStr },
          afterJson: { creditLimit: nextLimitStr },
          reason: `Updated credit limit for ${updated.name}`,
          ipAddress: ipAddress ?? null,
        });
      }

      return {
        id: updated.id,
        name: updated.name,
        phone: updated.phone,
        address: updated.address,
        gstin: updated.gstin,
        creditLimit: nextLimitStr,
        paymentTermsDays: updated.paymentTermsDays,
        currentBalance: formatFixedMoney(updated.currentBalance),
        notes: updated.notes,
        isActive: updated.isActive,
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  } catch (err) {
    if (isUniqueError(err)) {
      throw conflictError(
        "CONFLICT",
        "A customer with this phone number already exists in this store",
      );
    }
    throw err;
  }
}

export { listCustomers } from "@/modules/customers/customer.queries";

/**
 * Verifies Customer AR sub-ledger invariant:
 * SUM(Customer.currentBalance) == Balance(Account 1200) == SUM(ledger debit - credit).
 */
export async function verifyCustomerReceivableIntegrity(storeId: string) {
  const [customers, ledgerAggs, gl1200] = await Promise.all([
    prisma.customer.findMany({
      where: { storeId },
      select: { id: true, currentBalance: true },
    }),
    prisma.customerLedgerEntry.groupBy({
      by: ["customerId"],
      where: { storeId },
      _sum: { debitAmount: true, creditAmount: true },
    }),
    getAccountBalance(prisma, storeId, "1200"),
  ]);

  const ledgerByCustomer = new Map(
    ledgerAggs.map((l) => [
      l.customerId,
      roundMoney(toDecimal(l._sum.debitAmount ?? 0).minus(toDecimal(l._sum.creditAmount ?? 0))),
    ]),
  );

  let sumReceivables = roundMoney(0);
  const mismatches: string[] = [];

  for (const c of customers) {
    const bal = roundMoney(c.currentBalance);
    const ledgerNet = ledgerByCustomer.get(c.id) ?? roundMoney(0);
    sumReceivables = roundMoney(sumReceivables.plus(bal));
    if (!bal.equals(ledgerNet)) {
      mismatches.push(
        `customer=${c.id} cached=${formatFixedMoney(bal)} ledger=${formatFixedMoney(ledgerNet)}`,
      );
    }
  }

  return {
    ok: mismatches.length === 0 && sumReceivables.equals(gl1200.netBalance),
    sumReceivables: formatFixedMoney(sumReceivables),
    glAccount1200Balance: formatFixedMoney(gl1200.netBalance),
    mismatches,
  };
}
