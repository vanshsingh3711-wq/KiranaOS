import type {
  CashbookDirection,
  CashbookEntryType,
  CashbookReferenceType,
  PaymentChannel,
  SupplierPaymentMethod,
} from "@prisma/client";
import type { DbTransactionClient } from "@/shared/db/prisma";
import { roundMoney, type DecimalInput } from "@/shared/decimal/money";
import { validationError } from "@/shared/errors/domain-error";

export function mapSupplierPaymentMethodToChannel(
  method: SupplierPaymentMethod,
): PaymentChannel {
  switch (method) {
    case "CASH":
      return "CASH";
    case "UPI":
      return "UPI";
    case "CARD":
      return "CARD";
    case "BANK_TRANSFER":
    case "CHEQUE":
      return "BANK_TRANSFER";
  }
}

export function mapChannelToGlAccountCode(channel: PaymentChannel): "1000" | "1010" {
  return channel === "CASH" ? "1000" : "1010";
}

export async function recordCashbookEntry(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    paymentChannel: PaymentChannel;
    direction: CashbookDirection;
    entryType: CashbookEntryType;
    amount: DecimalInput;
    referenceType: CashbookReferenceType;
    referenceId: string;
    entryDate?: Date;
    actorUserId: string;
    notes?: string | null;
  },
) {
  const amount = roundMoney(params.amount);
  if (!amount.greaterThan(0)) {
    throw validationError("Cashbook entry amount must be greater than zero");
  }

  let sessionId: string | null = null;
  if (params.paymentChannel === "CASH") {
    const openSession = await tx.cashRegisterSession.findFirst({
      where: { storeId: params.storeId, status: "OPEN" },
      select: { id: true },
    });
    sessionId = openSession?.id ?? null;
  }

  return tx.cashbookEntry.create({
    data: {
      storeId: params.storeId,
      sessionId,
      paymentChannel: params.paymentChannel,
      direction: params.direction,
      entryType: params.entryType,
      amount,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      entryDate: params.entryDate ?? new Date(),
      actorUserId: params.actorUserId,
      notes: params.notes?.trim() || null,
    },
  });
}
