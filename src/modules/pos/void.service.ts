import type { PaymentChannel } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal, type DecimalInput } from "@/shared/decimal/money";
import { conflictError, notFoundError } from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { mapChannelToGlAccountCode, recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import { appendCustomerLedgerAndUpdateBalance } from "@/modules/customers/customer.service";
import {
  increaseStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";

export async function voidCompletedSaleInTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    saleId: string;
    actorUserId: string;
    reason: string;
    ipAddress?: string | null;
  },
) {
  const { storeId, saleId, actorUserId, reason, ipAddress } = params;
  const lockedRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT "id", "status" FROM "Sale"
    WHERE "id" = ${saleId}::uuid AND "storeId" = ${storeId}::uuid
    FOR UPDATE
  `;
  const locked = lockedRows[0];
  if (!locked) {
    throw notFoundError("Sale invoice not found");
  }
  if (locked.status !== "COMPLETED") {
    throw conflictError(
      "CONFLICT",
      `Only COMPLETED bills can be voided (current status: ${locked.status})`,
    );
  }

  const sale = await tx.sale.findUniqueOrThrow({
    where: { id: saleId },
    include: {
      items: true,
      payments: true,
    },
  });

  // Pre-lock InventoryBalance rows in ascending productId order
  const uniqueProductIds = Array.from(
    new Set(sale.items.map((it) => it.productId)),
  ).sort((a, b) => a.localeCompare(b));
  for (const pid of uniqueProductIds) {
    await lockAndEnsureInventoryBalance(tx, storeId, pid);
  }

  // Restore stock at exact frozen COGS cost from original sale
  for (const item of sale.items) {
    await increaseStock(tx, {
      storeId,
      productId: item.productId,
      movementType: "SALE_CANCEL_REVERSAL",
      qtyBase: item.baseQty,
      unitCostBase: item.wacCostPerBaseUnit,
      totalCostOverride: item.cogsTotal,
      displayUnitId: item.unitId,
      displayQty: item.unitQty,
      conversionFactor: item.conversionFactor,
      referenceType: "SALE",
      referenceId: sale.id,
      reason: `Void reversal of ${sale.invoiceNumber}: ${reason}`,
      actorUserId,
    });
  }

  const voidedAt = new Date();
  const creditAmt = roundMoney(sale.creditAmount);

  if (creditAmt.greaterThan(0) && sale.customerId) {
    await appendCustomerLedgerAndUpdateBalance(tx, {
      storeId,
      customerId: sale.customerId,
      entryType: "VOID_REVERSAL_CREDIT",
      referenceType: "SALE_VOID",
      referenceId: sale.id,
      creditAmount: creditAmt,
      entryDate: voidedAt,
      notes: `Voided bill ${sale.invoiceNumber}`,
      actorUserId,
    });
  }

  // Aggregate payments per channel and record outgoing refund CashbookEntry
  const channelTotalsMap = new Map<PaymentChannel, Decimal>();
  for (const p of sale.payments) {
    const prev = channelTotalsMap.get(p.paymentMethod) ?? roundMoney(0);
    channelTotalsMap.set(p.paymentMethod, roundMoney(prev.plus(p.amount)));
  }
  const channelTotals = Array.from(channelTotalsMap.entries()).map(([channel, amount]) => ({
    channel,
    amount,
  }));

  for (const ch of channelTotals) {
    await recordCashbookEntry(tx, {
      storeId,
      paymentChannel: ch.channel,
      direction: "OUT",
      entryType: "SALE_VOID_REFUND",
      amount: ch.amount,
      referenceType: "SALE",
      referenceId: sale.id,
      entryDate: voidedAt,
      actorUserId,
      notes: `Void reversal ${sale.invoiceNumber}`,
    });
  }

  // Mirror GL Reversal
  const glLines: Array<{
    accountCode: string;
    debitAmount?: DecimalInput;
    creditAmount?: DecimalInput;
    memo?: string;
  }> = [];

  const taxable = roundMoney(sale.taxableAmount);
  const tax = roundMoney(sale.taxAmount);
  const roundOff = roundMoney(sale.roundOffAmount);
  const totalCogs = roundMoney(sale.totalCogs);

  if (taxable.greaterThan(0)) {
    glLines.push({
      accountCode: "4000",
      debitAmount: taxable,
      memo: `Void ${sale.invoiceNumber} revenue reversal`,
    });
  }
  if (tax.greaterThan(0)) {
    glLines.push({
      accountCode: "2100",
      debitAmount: tax,
      memo: `Void ${sale.invoiceNumber} GST output reversal`,
    });
  }
  if (roundOff.greaterThan(0)) {
    glLines.push({
      accountCode: "6400",
      debitAmount: roundOff,
      memo: `Void ${sale.invoiceNumber} rounding reversal`,
    });
  } else if (roundOff.isNegative()) {
    glLines.push({
      accountCode: "6400",
      creditAmount: roundOff.abs(),
      memo: `Void ${sale.invoiceNumber} rounding reversal`,
    });
  }

  for (const ch of channelTotals) {
    glLines.push({
      accountCode: mapChannelToGlAccountCode(ch.channel),
      creditAmount: ch.amount,
      memo: `Void ${sale.invoiceNumber} ${ch.channel} refund`,
    });
  }
  if (creditAmt.greaterThan(0)) {
    glLines.push({
      accountCode: "1200",
      creditAmount: creditAmt,
      memo: `Void ${sale.invoiceNumber} AR reversal`,
    });
  }

  if (totalCogs.greaterThan(0)) {
    glLines.push(
      {
        accountCode: "1300",
        debitAmount: totalCogs,
        memo: `Void ${sale.invoiceNumber} stock restored`,
      },
      {
        accountCode: "5000",
        creditAmount: totalCogs,
        memo: `Void ${sale.invoiceNumber} COGS reversal`,
      },
    );
  }

  let journalEntryNumber: string | null = null;
  if (glLines.length >= 2) {
    const jrn = await postJournalEntry(tx, {
      storeId,
      actorUserId,
      sourceType: "SALE_VOID",
      sourceId: sale.id,
      entryDate: voidedAt,
      description: `Void reversal of ${sale.invoiceNumber}`,
      lines: glLines,
    });
    journalEntryNumber = jrn.entryNumber;
  }

  await tx.sale.update({
    where: { id: sale.id },
    data: {
      status: "CANCELLED",
      voidReason: reason,
      voidedByUserId: actorUserId,
      voidedAt,
    },
  });

  await recordAuditLog(tx, {
    storeId,
    actorUserId,
    action: "SALE_VOIDED",
    entityType: "Sale",
    entityId: sale.id,
    beforeJson: {
      status: "COMPLETED",
      invoiceNumber: sale.invoiceNumber,
      grandTotal: formatFixedMoney(toDecimal(sale.grandTotal)),
    },
    afterJson: {
      status: "CANCELLED",
      journalEntryNumber,
    },
    reason,
    ipAddress: ipAddress ?? null,
  });

  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    status: "CANCELLED" as const,
    voidedAt: voidedAt.toISOString(),
    journalEntryNumber,
  };
}

export async function voidCompletedSale(params: {
  storeId: string;
  saleId: string;
  actorUserId: string;
  idempotencyKey: string;
  reason: string;
  ipAddress?: string | null;
}) {
  const { storeId, saleId, actorUserId, idempotencyKey, reason, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/sales/${saleId}/void`,
      payload: { saleId, reason },
      statusCode: 200,
      execute: () =>
        voidCompletedSaleInTx(tx, {
          storeId,
          saleId,
          actorUserId,
          reason,
          ipAddress,
        }),
    });
  });
}
