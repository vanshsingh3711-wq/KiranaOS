import type { Prisma } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import {
  businessRuleError,
  conflictError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { getAccountBalance, postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { mapChannelToGlAccountCode, recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import type {
  CashbookQuery,
  CloseCashRegisterInput,
  OpenCashRegisterInput,
  OwnerTransactionInput,
} from "@/modules/cashbook/register.schema";
import { parseExpiryDateOrNull } from "@/modules/inventory/batch.service";

function getStoreTodayIso(timeZone = "Asia/Kolkata", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export async function getCurrentCashRegisterState(storeId: string) {
  const [store, openSession, lastClosed, glCash, heldBillsCount] = await Promise.all([
    prisma.store.findUniqueOrThrow({
      where: { id: storeId },
      select: { timezone: true },
    }),
    prisma.cashRegisterSession.findFirst({
      where: { storeId, status: "OPEN" },
      include: { openedBy: { select: { fullName: true } } },
    }),
    prisma.cashRegisterSession.findFirst({
      where: { storeId, status: "CLOSED" },
      orderBy: [{ closedAt: "desc" }],
      select: {
        id: true,
        businessDate: true,
        countedClosingCash: true,
        varianceAmount: true,
        closedAt: true,
      },
    }),
    getAccountBalance(prisma, storeId, "1000"),
    prisma.sale.count({ where: { storeId, status: "HELD" } }),
  ]);

  if (!openSession) {
    return {
      isOpen: false,
      todayIso: getStoreTodayIso(store.timezone),
      currentGlCashBalance: formatFixedMoney(glCash.netBalance),
      suggestedOpeningCash: lastClosed?.countedClosingCash
        ? formatFixedMoney(lastClosed.countedClosingCash)
        : formatFixedMoney(glCash.netBalance),
      lastClosedSession: lastClosed
        ? {
            id: lastClosed.id,
            businessDate: lastClosed.businessDate.toISOString().slice(0, 10),
            countedClosingCash: formatFixedMoney(lastClosed.countedClosingCash ?? 0),
            varianceAmount: formatFixedMoney(lastClosed.varianceAmount ?? 0),
            closedAt: lastClosed.closedAt?.toISOString() ?? null,
          }
        : null,
      openSession: null,
      heldBillsCount,
    };
  }

  const [inAgg, outAgg] = await Promise.all([
    prisma.cashbookEntry.aggregate({
      where: {
        storeId,
        sessionId: openSession.id,
        paymentChannel: "CASH",
        direction: "IN",
      },
      _sum: { amount: true },
    }),
    prisma.cashbookEntry.aggregate({
      where: {
        storeId,
        sessionId: openSession.id,
        paymentChannel: "CASH",
        direction: "OUT",
      },
      _sum: { amount: true },
    }),
  ]);

  const opening = roundMoney(openSession.openingCash);
  const cashIn = roundMoney(inAgg._sum.amount ?? 0);
  const cashOut = roundMoney(outAgg._sum.amount ?? 0);
  const expectedClosing = roundMoney(opening.plus(cashIn).minus(cashOut));

  return {
    isOpen: true,
    todayIso: getStoreTodayIso(store.timezone),
    currentGlCashBalance: formatFixedMoney(glCash.netBalance),
    suggestedOpeningCash: formatFixedMoney(expectedClosing),
    lastClosedSession: null,
    heldBillsCount,
    openSession: {
      id: openSession.id,
      businessDate: openSession.businessDate.toISOString().slice(0, 10),
      openedByName: openSession.openedBy.fullName,
      openedAt: openSession.openedAt.toISOString(),
      openingCash: formatFixedMoney(opening),
      cashIn: formatFixedMoney(cashIn),
      cashOut: formatFixedMoney(cashOut),
      expectedClosingCash: formatFixedMoney(expectedClosing),
    },
  };
}

export async function openCashRegister(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: OpenCashRegisterInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  try {
    return await prisma.$transaction(async (tx) => {
      return withIdempotency(tx, {
        storeId,
        key: idempotencyKey,
        endpoint: "POST:/api/v1/cash-register/open",
        payload: input,
        statusCode: 201,
        execute: async () => {
          const existingOpen = await tx.cashRegisterSession.findFirst({
            where: { storeId, status: "OPEN" },
            select: { id: true },
          });
          if (existingOpen) {
            throw conflictError("REGISTER_ALREADY_OPEN", "Cash register is already open");
          }

          const store = await tx.store.findUniqueOrThrow({
            where: { id: storeId },
            select: { timezone: true },
          });

          const businessDate =
            parseExpiryDateOrNull(input.businessDate) ??
            new Date(`${getStoreTodayIso(store.timezone)}T00:00:00.000Z`);

          const openingCash = roundMoney(input.openingCash);
          const glCash = await getAccountBalance(tx, storeId, "1000");

          // If opening float differs from Account 1000 ledger balance, align via Owner Capital/Drawing
          // BEFORE creating session entries so expectedClosingCash === Account 1000 at all times.
          const session = await tx.cashRegisterSession.create({
            data: {
              storeId,
              businessDate,
              openedByUserId: actorUserId,
              openingCash,
              status: "OPEN",
            },
          });

          const diff = roundMoney(openingCash.minus(glCash.netBalance));
          if (!diff.isZero()) {
            const absDiff = diff.abs();
            const isFloatAdded = diff.greaterThan(0);

            await tx.cashbookEntry.create({
              data: {
                storeId,
                sessionId: null,
                paymentChannel: "CASH",
                direction: isFloatAdded ? "IN" : "OUT",
                entryType: isFloatAdded ? "OWNER_CAPITAL" : "OWNER_DRAWING",
                amount: absDiff,
                referenceType: "CASH_REGISTER",
                referenceId: session.id,
                actorUserId,
                notes: isFloatAdded
                  ? "Opening cash drawer float adjustment"
                  : "Opening drawer cash reduction",
              },
            });

            await postJournalEntry(tx, {
              storeId,
              actorUserId,
              sourceType: "OWNER_TX",
              sourceId: session.id,
              entryTag: "OPEN_FLOAT",
              description: `Register open float adjustment (${businessDate.toISOString().slice(0, 10)})`,
              lines: isFloatAdded
                ? [
                    { accountCode: "1000", debitAmount: absDiff, memo: "Opening cash float" },
                    { accountCode: "3000", creditAmount: absDiff, memo: "Owner capital float" },
                  ]
                : [
                    { accountCode: "3100", debitAmount: absDiff, memo: "Opening drawer withdrawal" },
                    { accountCode: "1000", creditAmount: absDiff, memo: "Cash reduction" },
                  ],
            });
          }

          return {
            id: session.id,
            businessDate: session.businessDate.toISOString().slice(0, 10),
            openingCash: formatFixedMoney(openingCash),
            status: session.status,
            openedAt: session.openedAt.toISOString(),
          };
        },
      });
    });
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      throw conflictError("REGISTER_ALREADY_OPEN", "Cash register is already open");
    }
    throw err;
  }
}

export async function closeCashRegister(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CloseCashRegisterInput;
  ipAddress?: string | null;
}) {
  const { storeId, actorUserId, idempotencyKey, input, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/cash-register/close",
      payload: input,
      statusCode: 200,
      execute: async () => {
        const lockedRows = await tx.$queryRaw<
          Array<{ id: string; openingCash: Decimal.Value }>
        >`
          SELECT "id", "openingCash"
          FROM "CashRegisterSession"
          WHERE "storeId" = ${storeId}::uuid AND "status" = 'OPEN'
          FOR UPDATE
        `;
        const open = lockedRows[0];
        if (!open) {
          throw businessRuleError(
            "DAY_REGISTER_CLOSED",
            "No open cash register session found to close",
          );
        }

        const heldCount = await tx.sale.count({ where: { storeId, status: "HELD" } });
        if (heldCount > 0 && !input.allowHeldBills) {
          throw conflictError(
            "CONFLICT",
            `${heldCount} held bill(s) remain open at POS. Complete or discard them before closing the day.`,
          );
        }

        const [inAgg, outAgg] = await Promise.all([
          tx.cashbookEntry.aggregate({
            where: {
              storeId,
              sessionId: open.id,
              paymentChannel: "CASH",
              direction: "IN",
            },
            _sum: { amount: true },
          }),
          tx.cashbookEntry.aggregate({
            where: {
              storeId,
              sessionId: open.id,
              paymentChannel: "CASH",
              direction: "OUT",
            },
            _sum: { amount: true },
          }),
        ]);

        const openingCash = roundMoney(open.openingCash);
        const cashIn = roundMoney(inAgg._sum.amount ?? 0);
        const cashOut = roundMoney(outAgg._sum.amount ?? 0);
        const expectedClosing = roundMoney(openingCash.plus(cashIn).minus(cashOut));
        const countedClosing = roundMoney(input.countedClosingCash);
        const variance = roundMoney(countedClosing.minus(expectedClosing));
        const closedAt = new Date();

        let varianceJournalNumber: string | null = null;
        if (!variance.isZero()) {
          const absVar = variance.abs();
          const isOver = variance.greaterThan(0);

          await tx.cashbookEntry.create({
            data: {
              storeId,
              sessionId: open.id,
              paymentChannel: "CASH",
              direction: isOver ? "IN" : "OUT",
              entryType: "CLOSING_VARIANCE",
              amount: absVar,
              referenceType: "CASH_REGISTER",
              referenceId: open.id,
              entryDate: closedAt,
              actorUserId,
              notes: isOver ? "Cash register overage at closing" : "Cash register shortage at closing",
            },
          });

          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "CASH_VARIANCE",
            sourceId: open.id,
            entryDate: closedAt,
            description: `Day close variance (${isOver ? "Over" : "Short"} ₹${formatFixedMoney(absVar)})`,
            lines: isOver
              ? [
                  { accountCode: "1000", debitAmount: absVar, memo: "Cash overage" },
                  { accountCode: "6200", creditAmount: absVar, memo: "Cash over/short credit" },
                ]
              : [
                  { accountCode: "6200", debitAmount: absVar, memo: "Cash shortage" },
                  { accountCode: "1000", creditAmount: absVar, memo: "Cash adjustment" },
                ],
          });
          varianceJournalNumber = jrn.entryNumber;

          await recordAuditLog(tx, {
            storeId,
            actorUserId,
            action: "CLOSING_VARIANCE",
            entityType: "CashRegisterSession",
            entityId: open.id,
            beforeJson: { expectedClosingCash: formatFixedMoney(expectedClosing) },
            afterJson: {
              countedClosingCash: formatFixedMoney(countedClosing),
              varianceAmount: formatFixedMoney(variance),
              journalEntryNumber: varianceJournalNumber,
            },
            reason: input.closingNotes?.trim() || "Day close drawer count variance",
            ipAddress: ipAddress ?? null,
          });
        }

        await tx.cashRegisterSession.update({
          where: { id: open.id },
          data: {
            status: "CLOSED",
            closedByUserId: actorUserId,
            closedAt,
            expectedClosingCash: expectedClosing,
            countedClosingCash: countedClosing,
            varianceAmount: variance,
            closingNotes: input.closingNotes?.trim() || null,
          },
        });

        return {
          id: open.id,
          status: "CLOSED" as const,
          openingCash: formatFixedMoney(openingCash),
          cashIn: formatFixedMoney(cashIn),
          cashOut: formatFixedMoney(cashOut),
          expectedClosingCash: formatFixedMoney(expectedClosing),
          countedClosingCash: formatFixedMoney(countedClosing),
          varianceAmount: formatFixedMoney(variance),
          varianceJournalNumber,
          closedAt: closedAt.toISOString(),
        };
      },
    });
  });
}

export async function recordOwnerTransaction(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: OwnerTransactionInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  const txDate = input.txDate ? new Date(input.txDate) : new Date();
  if (Number.isNaN(txDate.getTime())) {
    throw validationError("Invalid txDate");
  }

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/cashbook/owner-transactions",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const amount = roundMoney(input.amount);
        const created = await tx.ownerTransaction.create({
          data: {
            storeId,
            txType: input.txType,
            paymentChannel: input.paymentChannel,
            amount,
            referenceNumber: input.referenceNumber?.trim() || null,
            txDate,
            notes: input.notes?.trim() || null,
            actorUserId,
          },
        });

        const isCapital = input.txType === "OWNER_CAPITAL";
        await recordCashbookEntry(tx, {
          storeId,
          paymentChannel: input.paymentChannel,
          direction: isCapital ? "IN" : "OUT",
          entryType: isCapital ? "OWNER_CAPITAL" : "OWNER_DRAWING",
          amount,
          referenceType: "OWNER_TX",
          referenceId: created.id,
          entryDate: txDate,
          actorUserId,
          notes:
            input.notes?.trim() ||
            (isCapital ? "Owner Capital Introduced" : "Owner Cash Withdrawal (Drawing)"),
        });

        const cashGlCode = mapChannelToGlAccountCode(input.paymentChannel);
        const jrn = await postJournalEntry(tx, {
          storeId,
          actorUserId,
          sourceType: "OWNER_TX",
          sourceId: created.id,
          entryDate: txDate,
          description: isCapital ? "Owner Capital Introduced" : "Owner Drawings",
          lines: isCapital
            ? [
                { accountCode: cashGlCode, debitAmount: amount, memo: "Capital deposit" },
                { accountCode: "3000", creditAmount: amount, memo: "Owner Capital Equity" },
              ]
            : [
                { accountCode: "3100", debitAmount: amount, memo: "Owner Drawings Equity" },
                { accountCode: cashGlCode, creditAmount: amount, memo: "Owner withdrawal" },
              ],
        });

        return {
          id: created.id,
          txType: created.txType,
          paymentChannel: created.paymentChannel,
          amount: formatFixedMoney(amount),
          txDate: created.txDate.toISOString(),
          notes: created.notes,
          journalEntryNumber: jrn.entryNumber,
        };
      },
    });
  });
}

export async function listCashbookEntries(storeId: string, query: CashbookQuery) {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    dateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    dateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where: Prisma.CashbookEntryWhereInput = {
    storeId,
    ...(query.channel ? { paymentChannel: query.channel } : {}),
    ...(query.direction ? { direction: query.direction } : {}),
    ...(dateFilter.gte || dateFilter.lte ? { entryDate: dateFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows, inAgg, outAgg] = await Promise.all([
    prisma.cashbookEntry.count({ where }),
    prisma.cashbookEntry.findMany({
      where,
      include: { actor: { select: { fullName: true } } },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
    prisma.cashbookEntry.aggregate({
      where: { ...where, direction: "IN" },
      _sum: { amount: true },
    }),
    prisma.cashbookEntry.aggregate({
      where: { ...where, direction: "OUT" },
      _sum: { amount: true },
    }),
  ]);

  const totalIn = roundMoney(inAgg._sum.amount ?? 0);
  const totalOut = roundMoney(outAgg._sum.amount ?? 0);

  return {
    items: rows.map((r) => ({
      id: r.id,
      paymentChannel: r.paymentChannel,
      direction: r.direction,
      entryType: r.entryType,
      amount: formatFixedMoney(r.amount),
      referenceType: r.referenceType,
      referenceId: r.referenceId,
      entryDate: r.entryDate.toISOString(),
      notes: r.notes,
      actorName: r.actor.fullName,
    })),
    summary: {
      totalIn: formatFixedMoney(totalIn),
      totalOut: formatFixedMoney(totalOut),
      netFlow: formatFixedMoney(roundMoney(totalIn.minus(totalOut))),
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

/**
 * Verifies the physical Cashbook Invariant:
 * SUM(CashbookEntry[CASH].IN) - SUM(CashbookEntry[CASH].OUT) === Balance(Account 1000).
 */
export async function verifyCashbookIntegrity(storeId: string) {
  const [cashInAgg, cashOutAgg, gl1000] = await Promise.all([
    prisma.cashbookEntry.aggregate({
      where: { storeId, paymentChannel: "CASH", direction: "IN" },
      _sum: { amount: true },
    }),
    prisma.cashbookEntry.aggregate({
      where: { storeId, paymentChannel: "CASH", direction: "OUT" },
      _sum: { amount: true },
    }),
    getAccountBalance(prisma, storeId, "1000"),
  ]);

  const totalIn = roundMoney(toDecimal(cashInAgg._sum.amount ?? 0));
  const totalOut = roundMoney(toDecimal(cashOutAgg._sum.amount ?? 0));
  const cashbookNet = roundMoney(totalIn.minus(totalOut));

  return {
    ok: cashbookNet.equals(gl1000.netBalance),
    cashbookNet: formatFixedMoney(cashbookNet),
    glAccount1000Balance: formatFixedMoney(gl1000.netBalance),
  };
}

export async function listOwnerTransactions(storeId: string, limit = 50) {
  const rows = await prisma.ownerTransaction.findMany({
    where: { storeId },
    include: { actor: { select: { fullName: true } } },
    orderBy: [{ txDate: "desc" }, { createdAt: "desc" }],
    take: Math.min(Math.max(limit, 1), 100),
  });

  return rows.map((r) => ({
    id: r.id,
    txType: r.txType,
    paymentChannel: r.paymentChannel,
    amount: formatFixedMoney(r.amount),
    referenceNumber: r.referenceNumber,
    txDate: r.txDate.toISOString(),
    notes: r.notes,
    actorName: r.actor.fullName,
  }));
}
