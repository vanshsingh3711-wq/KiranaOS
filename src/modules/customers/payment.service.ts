import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney } from "@/shared/decimal/money";
import {
  businessRuleError,
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { mapChannelToGlAccountCode, recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import type { RecordCustomerPaymentInput } from "@/modules/customers/customer.schema";
import {
  appendCustomerLedgerAndUpdateBalance,
  lockCustomerRow,
} from "@/modules/customers/customer.service";
import { nextDocumentNumber } from "@/modules/store/sequence";
import { triggerAutoWhatsAppForPayment } from "@/modules/whatsapp/whatsapp.service";

export async function recordCustomerPayment(params: {
  storeId: string;
  customerId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: RecordCustomerPaymentInput;
  baseUrl?: string;
}) {
  const { storeId, customerId, actorUserId, idempotencyKey, input, baseUrl } = params;

  const receivedDate = input.receivedDate ? new Date(input.receivedDate) : new Date();
  if (Number.isNaN(receivedDate.getTime())) {
    throw validationError("Invalid receivedDate");
  }

  const result = await prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/customers/${customerId}/payments`,
      payload: input,
      statusCode: 201,
      execute: async () => {
        const payAmount = roundMoney(input.amount);
        if (!payAmount.greaterThan(0)) {
          throw validationError("Payment amount must be greater than zero");
        }

        const customer = await lockCustomerRow(tx, storeId, customerId);
        if (payAmount.greaterThan(customer.currentBalance)) {
          throw businessRuleError(
            "NEGATIVE_BALANCE_NOT_ALLOWED",
            `Payment ₹${formatFixedMoney(payAmount)} exceeds customer outstanding Udhaar ₹${formatFixedMoney(customer.currentBalance)}`,
          );
        }

        if (input.saleId) {
          const sale = await tx.sale.findFirst({
            where: { id: input.saleId, storeId, customerId },
            select: { id: true, status: true },
          });
          if (!sale) {
            throw notFoundError("Linked credit sale was not found for this customer");
          }
          if (sale.status === "CANCELLED" || sale.status === "HELD") {
            throw businessRuleError("CONFLICT", "Cannot link repayment to a cancelled or held sale");
          }
        }

        const receiptNumber = await nextDocumentNumber(tx, storeId, "PAYMENT_IN", receivedDate);

        const payment = await tx.customerPayment.create({
          data: {
            storeId,
            receiptNumber,
            customerId,
            saleId: input.saleId ?? null,
            amount: payAmount,
            paymentMethod: input.paymentMethod,
            referenceNumber: input.referenceNumber?.trim() || null,
            receivedDate,
            notes: input.notes?.trim() || null,
            status: "POSTED",
            receivedByUserId: actorUserId,
          },
        });

        const ledger = await appendCustomerLedgerAndUpdateBalance(tx, {
          storeId,
          customerId,
          entryType: "PAYMENT_CREDIT",
          referenceType: "PAYMENT",
          referenceId: payment.id,
          creditAmount: payAmount,
          entryDate: receivedDate,
          notes: input.notes?.trim() || `Udhaar repayment ${receiptNumber}`,
          actorUserId,
        });

        const channel = input.paymentMethod;
        const cashAccountCode = mapChannelToGlAccountCode(channel);

        await recordCashbookEntry(tx, {
          storeId,
          paymentChannel: channel,
          direction: "IN",
          entryType: "CUSTOMER_PAYMENT",
          amount: payAmount,
          referenceType: "CUSTOMER_PAYMENT",
          referenceId: payment.id,
          entryDate: receivedDate,
          actorUserId,
          notes: `${customer.name} (${receiptNumber})`,
        });

        // GL Entry: DR Cash/Bank (1000/1010) / CR Accounts Receivable (1200) — NEVER hits Revenue
        const journal = await postJournalEntry(tx, {
          storeId,
          actorUserId,
          sourceType: "CUSTOMER_PAYMENT",
          sourceId: payment.id,
          entryDate: receivedDate,
          description: `Customer Udhaar collection ${receiptNumber} from ${customer.name}`,
          lines: [
            {
              accountCode: cashAccountCode,
              debitAmount: payAmount,
              memo: `${receiptNumber} ${channel} receipt`,
            },
            {
              accountCode: "1200",
              creditAmount: payAmount,
              memo: `${receiptNumber} AR settlement`,
            },
          ],
        });

        return {
          id: payment.id,
          receiptNumber: payment.receiptNumber,
          customerId: payment.customerId,
          saleId: payment.saleId,
          amount: formatFixedMoney(payAmount),
          paymentMethod: payment.paymentMethod,
          referenceNumber: payment.referenceNumber,
          balanceAfter: formatFixedMoney(ledger.balanceAfter),
          journalEntryNumber: journal.entryNumber,
          receivedDate: payment.receivedDate.toISOString(),
        };
      },
    });
  });

  const whatsappAuto = await triggerAutoWhatsAppForPayment({
    storeId,
    actorUserId,
    paymentId: result.data.id,
    replayed: result.replayed,
    baseUrl,
  });
  if (whatsappAuto.triggered) {
    return {
      ...result,
      data: { ...result.data, whatsappAuto },
    };
  }

  return result;
}

/**
 * Reverses a previously posted CustomerPayment safely via compensating ledger,
 * cashbook OUT, balanced GL entry (DR 1200 / CR Cash or Bank), and AuditLog.
 * Never hard-deletes financial entries.
 */
export async function reverseCustomerPayment(params: {
  storeId: string;
  customerId: string;
  paymentId: string;
  actorUserId: string;
  idempotencyKey: string;
  reason: string;
  ipAddress?: string | null;
}) {
  const { storeId, customerId, paymentId, actorUserId, idempotencyKey, reason, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/customers/${customerId}/payments/${paymentId}/void`,
      payload: { paymentId, reason },
      statusCode: 200,
      execute: async () => {
        const customer = await lockCustomerRow(tx, storeId, customerId);
        const payment = await tx.customerPayment.findFirst({
          where: { id: paymentId, storeId, customerId },
        });
        if (!payment) {
          throw notFoundError("Customer payment not found");
        }
        if (payment.status === "REVERSED") {
          throw conflictError("ALREADY_REVERSED", "This payment has already been reversed");
        }

        const payAmount = roundMoney(payment.amount);
        const reversalDate = new Date();
        const prevBalance = formatFixedMoney(customer.currentBalance);

        await tx.customerPayment.update({
          where: { id: payment.id },
          data: { status: "REVERSED" },
        });

        const ledger = await appendCustomerLedgerAndUpdateBalance(tx, {
          storeId,
          customerId,
          entryType: "PAYMENT_REVERSAL_DEBIT",
          referenceType: "PAYMENT",
          referenceId: payment.id,
          debitAmount: payAmount,
          entryDate: reversalDate,
          notes: `Undo ${payment.receiptNumber}: ${reason.trim()}`,
          actorUserId,
        });

        const channel = payment.paymentMethod;
        const cashAccountCode = mapChannelToGlAccountCode(channel);

        await recordCashbookEntry(tx, {
          storeId,
          paymentChannel: channel,
          direction: "OUT",
          entryType: "CUSTOMER_PAYMENT_REVERSAL",
          amount: payAmount,
          referenceType: "CUSTOMER_PAYMENT",
          referenceId: payment.id,
          entryDate: reversalDate,
          actorUserId,
          notes: `Undo ${customer.name} (${payment.receiptNumber}): ${reason.trim()}`,
        });

        // GL Mirror Reversal: DR Accounts Receivable (1200) / CR Cash/Bank (1000/1010)
        const journal = await postJournalEntry(tx, {
          storeId,
          actorUserId,
          sourceType: "CUSTOMER_PAYMENT_REVERSAL",
          sourceId: payment.id,
          entryDate: reversalDate,
          description: `Undo customer payment ${payment.receiptNumber} (${customer.name}) — ${reason.trim()}`,
          lines: [
            {
              accountCode: "1200",
              debitAmount: payAmount,
              memo: `${payment.receiptNumber} AR reversal`,
            },
            {
              accountCode: cashAccountCode,
              creditAmount: payAmount,
              memo: `${payment.receiptNumber} ${channel} reversal`,
            },
          ],
        });

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "CUSTOMER_PAYMENT_REVERSED",
          entityType: "CustomerPayment",
          entityId: payment.id,
          beforeJson: {
            status: "POSTED",
            receiptNumber: payment.receiptNumber,
            amount: formatFixedMoney(payAmount),
            customerBalance: prevBalance,
          },
          afterJson: {
            status: "REVERSED",
            customerBalance: formatFixedMoney(ledger.balanceAfter),
            journalEntryNumber: journal.entryNumber,
          },
          reason: reason.trim(),
          ipAddress: ipAddress ?? null,
        });

        return {
          id: payment.id,
          receiptNumber: payment.receiptNumber,
          customerId: payment.customerId,
          status: "REVERSED" as const,
          amount: formatFixedMoney(payAmount),
          balanceAfter: formatFixedMoney(ledger.balanceAfter),
          journalEntryNumber: journal.entryNumber,
        };
      },
    });
  });
}
