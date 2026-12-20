import type { SupplierPaymentMethod } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, type DecimalInput } from "@/shared/decimal/money";
import {
  businessRuleError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import {
  mapChannelToGlAccountCode,
  mapSupplierPaymentMethodToChannel,
  recordCashbookEntry,
} from "@/modules/cashbook/cashbook.service";
import { nextDocumentNumber } from "@/modules/store/sequence";
import type { RecordSupplierPaymentInput } from "@/modules/suppliers/supplier.schema";
import {
  appendSupplierLedgerAndUpdateBalance,
  lockSupplierRow,
} from "@/modules/suppliers/supplier.service";

interface LockedPurchaseBalanceRow {
  id: string;
  purchaseNumber: string;
  supplierId: string;
  paidAmount: Decimal.Value;
  balanceDue: Decimal.Value;
  status: string;
}

export async function postSupplierPaymentInsideTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    supplierId: string;
    purchaseId?: string | null;
    amount: DecimalInput;
    paymentMethod: SupplierPaymentMethod;
    referenceNumber?: string | null;
    paymentDate?: Date;
    notes?: string | null;
    actorUserId: string;
    allowExceedPurchaseDue?: boolean;
  },
) {
  const payAmount = roundMoney(params.amount);
  if (!payAmount.greaterThan(0)) {
    throw validationError("Payment amount must be greater than zero");
  }

  const supplier = await lockSupplierRow(tx, params.storeId, params.supplierId);
  const payDate = params.paymentDate ?? new Date();

  if (params.purchaseId) {
    const purchaseRows = await tx.$queryRaw<LockedPurchaseBalanceRow[]>`
      SELECT "id", "purchaseNumber", "supplierId", "paidAmount", "balanceDue", "status"
      FROM "Purchase"
      WHERE "id" = ${params.purchaseId}::uuid
        AND "storeId" = ${params.storeId}::uuid
      FOR UPDATE
    `;

    const purchase = purchaseRows[0];
    if (!purchase || purchase.supplierId !== params.supplierId) {
      throw notFoundError("Linked purchase invoice was not found for this supplier");
    }
    if (purchase.status === "VOIDED") {
      throw businessRuleError("CONFLICT", "Cannot record payment against a voided purchase");
    }

    const currentDue = roundMoney(purchase.balanceDue);
    if (!params.allowExceedPurchaseDue && payAmount.greaterThan(currentDue)) {
      throw businessRuleError(
        "NEGATIVE_BALANCE_NOT_ALLOWED",
        `Payment ₹${formatFixedMoney(payAmount)} exceeds invoice ${purchase.purchaseNumber} balance due ₹${formatFixedMoney(currentDue)}`,
      );
    }

    await tx.purchase.update({
      where: { id: purchase.id },
      data: {
        paidAmount: roundMoney(roundMoney(purchase.paidAmount).plus(payAmount)),
        balanceDue: roundMoney(currentDue.minus(payAmount)),
      },
    });
  } else if (payAmount.greaterThan(supplier.currentPayableBalance)) {
    throw businessRuleError(
      "NEGATIVE_BALANCE_NOT_ALLOWED",
      `Payment ₹${formatFixedMoney(payAmount)} exceeds supplier outstanding payable ₹${formatFixedMoney(supplier.currentPayableBalance)}`,
    );
  }

  const paymentNumber = await nextDocumentNumber(tx, params.storeId, "PAYMENT_OUT", payDate);

  const payment = await tx.supplierPayment.create({
    data: {
      storeId: params.storeId,
      paymentNumber,
      supplierId: params.supplierId,
      purchaseId: params.purchaseId ?? null,
      amount: payAmount,
      paymentMethod: params.paymentMethod,
      referenceNumber: params.referenceNumber?.trim() || null,
      paymentDate: payDate,
      notes: params.notes?.trim() || null,
      status: "POSTED",
      createdByUserId: params.actorUserId,
    },
  });

  const ledger = await appendSupplierLedgerAndUpdateBalance(tx, {
    storeId: params.storeId,
    supplierId: params.supplierId,
    entryType: "PAYMENT_DEBIT",
    referenceType: "PAYMENT",
    referenceId: payment.id,
    debitAmount: payAmount,
    entryDate: payDate,
    notes: params.notes?.trim() || `Supplier payment ${paymentNumber}`,
    actorUserId: params.actorUserId,
  });

  const channel = mapSupplierPaymentMethodToChannel(params.paymentMethod);
  const cashAccountCode = mapChannelToGlAccountCode(channel);

  await recordCashbookEntry(tx, {
    storeId: params.storeId,
    paymentChannel: channel,
    direction: "OUT",
    entryType: "PURCHASE_PAYMENT",
    amount: payAmount,
    referenceType: "SUPPLIER_PAYMENT",
    referenceId: payment.id,
    entryDate: payDate,
    actorUserId: params.actorUserId,
    notes: `${supplier.name} (${paymentNumber})`,
  });

  const journal = await postJournalEntry(tx, {
    storeId: params.storeId,
    actorUserId: params.actorUserId,
    sourceType: "SUPPLIER_PAYMENT",
    sourceId: payment.id,
    entryDate: payDate,
    description: `Supplier payment ${paymentNumber} to ${supplier.name}`,
    lines: [
      {
        accountCode: "2000",
        debitAmount: payAmount,
        memo: `${paymentNumber} AP settlement`,
      },
      {
        accountCode: cashAccountCode,
        creditAmount: payAmount,
        memo: `${paymentNumber} ${channel} outflow`,
      },
    ],
  });

  return {
    id: payment.id,
    paymentNumber: payment.paymentNumber,
    supplierId: payment.supplierId,
    purchaseId: payment.purchaseId,
    amount: formatFixedMoney(payAmount),
    paymentMethod: payment.paymentMethod,
    referenceNumber: payment.referenceNumber,
    balanceAfter: formatFixedMoney(ledger.balanceAfter),
    journalEntryNumber: journal.entryNumber,
    paymentDate: payment.paymentDate.toISOString(),
  };
}

export async function recordSupplierPayment(params: {
  storeId: string;
  supplierId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: RecordSupplierPaymentInput;
}) {
  const { storeId, supplierId, actorUserId, idempotencyKey, input } = params;

  const paymentDate = input.paymentDate ? new Date(input.paymentDate) : new Date();
  if (Number.isNaN(paymentDate.getTime())) {
    throw validationError("Invalid paymentDate");
  }

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/suppliers/${supplierId}/payments`,
      payload: input,
      statusCode: 201,
      execute: async () =>
        postSupplierPaymentInsideTx(tx, {
          storeId,
          supplierId,
          purchaseId: input.purchaseId ?? null,
          amount: input.amount,
          paymentMethod: input.paymentMethod,
          referenceNumber: input.referenceNumber,
          paymentDate,
          notes: input.notes,
          actorUserId,
        }),
    });
  });
}
