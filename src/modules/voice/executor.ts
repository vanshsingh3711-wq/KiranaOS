import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import {
  businessRuleError,
  forbiddenError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { deriveEquivalentUnitPrice } from "@/modules/catalog/units";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { assertPermission, hasPermission } from "@/modules/auth/permissions";
import type { AuthContext } from "@/modules/auth/session";
import { recordCustomerPayment } from "@/modules/customers/payment.service";
import { createExpense, voidExpense } from "@/modules/expenses/expense.service";
import { recordStockAdjustment } from "@/modules/inventory/inventory.service";
import { createSale } from "@/modules/pos/sale.service";
import { voidCompletedSale } from "@/modules/pos/void.service";
import { createPurchaseReceipt } from "@/modules/purchases/purchase.service";

export const confirmVoiceCommandSchema = z.object({
  voiceLogId: z.string().uuid(),
  action: z.enum(["CONFIRM", "CANCEL"]).default("CONFIRM"),
  intentOverride: z
    .enum([
      "CREATE_SALE",
      "CUSTOMER_CREDIT",
      "CUSTOMER_REPAYMENT",
      "EXPENSE_ENTRY",
      "STOCK_ADJUSTMENT",
      "PURCHASE_ENTRY",
      "CANCEL_LAST",
    ])
    .optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        unitId: z.string().uuid(),
        unitQty: z.coerce.number().positive(),
        unitPriceOverride: z.coerce.number().nonnegative().optional(),
      }),
    )
    .optional(),
  paymentMode: z.enum(["CASH", "UPI", "CARD", "UDHAAR"]).optional(),
  customerId: z.string().uuid().nullable().optional(),
  supplierId: z.string().uuid().nullable().optional(),
  expenseCategoryId: z.string().uuid().nullable().optional(),
  amount: z.coerce.number().positive().optional(),
  stockDirection: z
    .enum(["ADJUSTMENT_IN", "ADJUSTMENT_OUT", "DAMAGE_WRITE_OFF", "EXPIRY_WRITE_OFF"])
    .optional(),
});

export interface VoiceExecutionResult {
  voiceLogId: string;
  status: "EXECUTED" | "CANCELLED";
  executedEntityType: string | null;
  executedEntityId: string | null;
  spokenResponse: string;
  summary: string;
  canUndo: boolean;
  data: unknown;
}

/**
 * Executes a confirmed Kirana Voice command strictly through the existing
 * validated POS, Customer, Expense, Inventory, Purchase, and Audit services.
 */
export async function executeConfirmedVoiceCommand(params: {
  auth: AuthContext;
  idempotencyKey: string;
  ipAddress?: string | null;
  baseUrl?: string;
  input: z.infer<typeof confirmVoiceCommandSchema>;
}): Promise<VoiceExecutionResult> {
  const { auth, idempotencyKey, ipAddress, baseUrl, input } = params;

  const log = await prisma.voiceCommandLog.findFirst({
    where: { id: input.voiceLogId, storeId: auth.storeId },
  });
  if (!log) {
    throw notFoundError("Voice command record not found");
  }

  if (log.status === "EXECUTED") {
    return {
      voiceLogId: log.id,
      status: "EXECUTED",
      executedEntityType: log.executedEntityType,
      executedEntityId: log.executedEntityId,
      spokenResponse: log.spokenResponse ?? "Command already executed.",
      summary: log.resolvedSummary ?? "Executed",
      canUndo:
        log.executedEntityType === "SALE" || log.executedEntityType === "EXPENSE",
      data: null,
    };
  }

  if (input.action === "CANCEL") {
    await prisma.voiceCommandLog.update({
      where: { id: log.id },
      data: {
        status: "CANCELLED",
        spokenResponse: "Voice command cancelled.",
      },
    });
    return {
      voiceLogId: log.id,
      status: "CANCELLED",
      executedEntityType: null,
      executedEntityId: null,
      spokenResponse: "Voice command cancelled.",
      summary: "Cancelled by user",
      canUndo: false,
      data: null,
    };
  }

  const intent = input.intentOverride ?? log.detectedIntent;
  const saved = (log.parsedPayloadJson ?? {}) as {
    parsed?: { paymentMode?: string | null; amount?: number | null; stockDirection?: string | null };
    resolvedItems?: Array<{
      qty: number;
      resolved?: { id: string; unitId: string; name: string; sellingPrice: string; purchasePrice: string } | null;
    }>;
    resolvedCustomer?: { id: string; name: string } | null;
    resolvedSupplier?: { id: string; name: string } | null;
    resolvedExpenseCategory?: { id: string; name: string } | null;
  };

  const resolvedCustomerId =
    input.customerId !== undefined ? input.customerId : saved.resolvedCustomer?.id ?? null;

  let executedEntityType: string | null = null;
  let executedEntityId: string | null = null;
  let summary = "";
  let spokenResponse = "";
  let data: unknown = null;
  let canUndo = false;

  if (intent === "CREATE_SALE" || intent === "CUSTOMER_CREDIT" || intent === "ADD_TO_CART") {
    assertPermission(auth.role, "pos:sell");

    const lines =
      input.items && input.items.length > 0
        ? input.items
        : (saved.resolvedItems ?? [])
            .filter((ri) => ri.resolved)
            .map((ri) => ({
              productId: ri.resolved!.id,
              unitId: ri.resolved!.unitId,
              unitQty: ri.qty,
            }));

    if (lines.length === 0) {
      throw validationError("Select at least one valid product from catalog before creating bill");
    }

    const mode =
      input.paymentMode ??
      (intent === "CUSTOMER_CREDIT" ? "UDHAAR" : saved.parsed?.paymentMode ?? "CASH");

    if (mode === "UDHAAR" && !resolvedCustomerId) {
      throw validationError("Select a customer for an Udhaar credit sale");
    }

    // Fetch authoritative DB selling prices cleanly (never use arbitrary frontend prices)
    const dbProducts = await prisma.product.findMany({
      where: {
        storeId: auth.storeId,
        id: { in: lines.map((l) => l.productId) },
        isActive: true,
      },
      include: {
        productUnits: { select: { unitId: true, factorToBase: true, unitSellingPrice: true } },
      },
    });
    const prodMap = new Map(dbProducts.map((p) => [p.id, p]));
    const store = await prisma.store.findUniqueOrThrow({
      where: { id: auth.storeId },
      select: { gstRegistrationType: true },
    });

    const { computePosSaleTotals } = await import("@/modules/pos/pricing");
    const pricing = computePosSaleTotals({
      gstRegistrationType: store.gstRegistrationType,
      billDiscountAmount: 0,
      lines: lines.map((l) => {
        const p = prodMap.get(l.productId);
        if (!p) throw notFoundError("Selected product not found");
        const pu = p.productUnits.find((u) => u.unitId === l.unitId);
        const defaultSalePu = p.productUnits.find((u) => u.unitId === p.defaultSaleUnitId);
        const factor = pu ? Number(pu.factorToBase) : 1;
        const defaultSaleFactor = defaultSalePu ? Number(defaultSalePu.factorToBase) : 1;
        const unitPrice = pu?.unitSellingPrice
          ? pu.unitSellingPrice.toFixed(2)
          : deriveEquivalentUnitPrice(p.sellingPrice, defaultSaleFactor, factor).toFixed(2);
        return {
          unitQty: l.unitQty,
          conversionFactor: factor,
          unitPrice,
          lineDiscountAmount: 0,
          taxMode: p.taxMode,
          gstRate: p.gstRate,
        };
      }),
    });

    const totalStr = pricing.grandTotal.toFixed(2);
    const saleRes = await createSale({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      ipAddress,
      baseUrl,
      input: {
        action: "COMPLETE",
        customerId: resolvedCustomerId,
        overrideCreditLimit: false,
        billDiscountAmount: "0.00",
        applyRoundOff: false,
        notes: `[Kirana Voice] "${log.transcript}"`,
        items: lines.map((l) => ({
          productId: l.productId,
          unitId: l.unitId,
          unitQty: String(l.unitQty),
          lineDiscountAmount: "0.00",
        })),
        payments:
          mode === "UDHAAR"
            ? []
            : [{ paymentMethod: mode as "CASH" | "UPI" | "CARD", amount: totalStr }],
        creditAmount: mode === "UDHAAR" ? totalStr : "0.00",
      },
    });

    data = saleRes.data;
    executedEntityType = "SALE";
    executedEntityId = saleRes.data.id;
    canUndo = hasPermission(auth.role, "pos:void_sale");
    summary = `Invoice ${saleRes.data.invoiceNumber} — ₹${saleRes.data.grandTotal} (${mode})`;
    spokenResponse = `Bill ${saleRes.data.invoiceNumber} completed for rupees ${saleRes.data.grandTotal} via ${mode}.`;
  } else if (intent === "CUSTOMER_REPAYMENT") {
    assertPermission(auth.role, "customer:read_write");
    const payAmt = input.amount ?? saved.parsed?.amount;
    if (!resolvedCustomerId || !payAmt || payAmt <= 0) {
      throw validationError("Customer and positive repayment amount are required");
    }
    const channel =
      (input.paymentMode === "UPI" || saved.parsed?.paymentMode === "UPI"
        ? "UPI"
        : input.paymentMode === "CARD" || saved.parsed?.paymentMode === "CARD"
          ? "CARD"
          : "CASH") as "CASH" | "UPI" | "CARD";

    const payRes = await recordCustomerPayment({
      storeId: auth.storeId,
      customerId: resolvedCustomerId,
      actorUserId: auth.userId,
      idempotencyKey,
      baseUrl,
      input: {
        amount: payAmt.toFixed(2),
        paymentMethod: channel,
        referenceNumber: null,
        notes: `[Kirana Voice] "${log.transcript}"`,
      },
    });

    data = payRes.data;
    executedEntityType = "CUSTOMER_PAYMENT";
    executedEntityId = payRes.data.id;
    summary = `Receipt ${payRes.data.receiptNumber} — ₹${payRes.data.amount} (${channel})`;
    spokenResponse = `Recorded repayment of rupees ${payRes.data.amount}. Receipt number ${payRes.data.receiptNumber}. Remaining Udhaar is rupees ${payRes.data.balanceAfter}.`;
  } else if (intent === "EXPENSE_ENTRY") {
    assertPermission(auth.role, "expense:write");
    const expAmt = input.amount ?? saved.parsed?.amount;
    const catId = input.expenseCategoryId ?? saved.resolvedExpenseCategory?.id;
    if (!catId || !expAmt || expAmt <= 0) {
      throw validationError("Expense category and positive amount are required");
    }
    const channel =
      (input.paymentMode === "UPI" || saved.parsed?.paymentMode === "UPI"
        ? "UPI"
        : "CASH") as "CASH" | "UPI";

    const expRes = await createExpense({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input: {
        categoryId: catId,
        amount: expAmt.toFixed(2),
        paymentMethod: channel,
        notes: `[Kirana Voice] "${log.transcript}"`,
      },
    });

    data = expRes.data;
    executedEntityType = "EXPENSE";
    executedEntityId = expRes.data.id;
    canUndo = true;
    summary = `Expense ${expRes.data.expenseNumber} — ₹${expRes.data.amount} (${expRes.data.categoryName})`;
    spokenResponse = `Recorded ${expRes.data.categoryName} expense of rupees ${expRes.data.amount}.`;
  } else if (intent === "STOCK_ADJUSTMENT") {
    assertPermission(auth.role, "inventory:adjust");
    const first =
      input.items && input.items[0]
        ? input.items[0]
        : saved.resolvedItems?.[0]?.resolved
          ? {
              productId: saved.resolvedItems[0].resolved.id,
              unitId: saved.resolvedItems[0].resolved.unitId,
              unitQty: saved.resolvedItems[0].qty,
            }
          : null;

    if (!first) {
      throw validationError("Select a product for stock adjustment");
    }

    const direction =
      input.stockDirection ??
      (saved.parsed?.stockDirection as
        | "ADJUSTMENT_IN"
        | "ADJUSTMENT_OUT"
        | "DAMAGE_WRITE_OFF"
        | "EXPIRY_WRITE_OFF"
        | undefined) ??
      "ADJUSTMENT_IN";

    const adjRes = await recordStockAdjustment({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      canViewCost: hasPermission(auth.role, "product:view_cost"),
      ipAddress,
      input: {
        productId: first.productId,
        unitId: first.unitId,
        qty: String(first.unitQty),
        movementType: direction,
        reason: `[Kirana Voice] "${log.transcript}"`,
      },
    });

    data = adjRes.data;
    executedEntityType = "STOCK_ADJUSTMENT";
    executedEntityId = first.productId;
    summary = `Stock ${direction}: ${adjRes.data.qtyDeltaBase} (${adjRes.data.productId})`;
    spokenResponse = `Stock adjustment recorded cleanly.`;
  } else if (intent === "PURCHASE_ENTRY") {
    assertPermission(auth.role, "purchase:write");
    const supplierId = input.supplierId ?? saved.resolvedSupplier?.id;
    const first =
      input.items && input.items[0]
        ? input.items[0]
        : saved.resolvedItems?.[0]?.resolved
          ? {
              productId: saved.resolvedItems[0].resolved.id,
              unitId: saved.resolvedItems[0].resolved.unitId,
              unitQty: saved.resolvedItems[0].qty,
              unitPriceOverride: Number(saved.resolvedItems[0].resolved.purchasePrice),
            }
          : null;

    if (!supplierId || !first) {
      throw validationError("Active supplier and product are required for purchase entry");
    }

    const prod = await prisma.product.findFirst({
      where: { id: first.productId, storeId: auth.storeId },
      select: { purchasePrice: true, gstRate: true },
    });
    if (!prod) throw notFoundError("Product not found");

    const unitRate = first.unitPriceOverride ?? Number(prod.purchasePrice);
    const purRes = await createPurchaseReceipt({
      storeId: auth.storeId,
      actorUserId: auth.userId,
      idempotencyKey,
      input: {
        supplierId,
        freightCharges: "0.00",
        notes: `[Kirana Voice] "${log.transcript}"`,
        items: [
          {
            productId: first.productId,
            unitId: first.unitId,
            unitQty: String(first.unitQty),
            unitPrice: unitRate.toFixed(2),
            discountAmount: "0.00",
            gstRate: prod.gstRate.toFixed(2),
          },
        ],
      },
    });

    data = purRes.data;
    executedEntityType = "PURCHASE";
    executedEntityId = purRes.data.id;
    summary = `Purchase ${purRes.data.purchaseNumber} — ₹${purRes.data.grandTotal}`;
    spokenResponse = `Purchase receipt ${purRes.data.purchaseNumber} recorded for rupees ${purRes.data.grandTotal}.`;
  } else if (intent === "CANCEL_LAST") {
    const lastExecuted = await prisma.voiceCommandLog.findFirst({
      where: {
        storeId: auth.storeId,
        actorUserId: auth.userId,
        status: "EXECUTED",
        executedEntityType: { in: ["SALE", "EXPENSE"] },
        executedEntityId: { not: null },
      },
      orderBy: [{ createdAt: "desc" }],
    });

    if (!lastExecuted || !lastExecuted.executedEntityId) {
      throw businessRuleError("CONFLICT", "No recent voice sale or expense found to undo");
    }

    if (lastExecuted.executedEntityType === "SALE") {
      if (!hasPermission(auth.role, "pos:void_sale")) {
        throw forbiddenError("Manager or Owner permission required to void a completed sale");
      }
      const voided = await voidCompletedSale({
        storeId: auth.storeId,
        saleId: lastExecuted.executedEntityId,
        actorUserId: auth.userId,
        idempotencyKey,
        reason: `[Kirana Voice Undo] "${log.transcript}"`,
        ipAddress,
      });
      data = voided.data;
      executedEntityType = "SALE_VOID";
      executedEntityId = lastExecuted.executedEntityId;
      summary = `Voided last voice bill (${lastExecuted.resolvedSummary ?? ""})`;
      spokenResponse = `Last voice bill has been cancelled and stock restored.`;
    } else {
      assertPermission(auth.role, "expense:write");
      const voided = await voidExpense({
        storeId: auth.storeId,
        expenseId: lastExecuted.executedEntityId,
        actorUserId: auth.userId,
        idempotencyKey,
        reason: `[Kirana Voice Undo] "${log.transcript}"`,
      });
      data = voided.data;
      executedEntityType = "EXPENSE_VOID";
      executedEntityId = lastExecuted.executedEntityId;
      summary = `Voided last voice expense (${lastExecuted.resolvedSummary ?? ""})`;
      spokenResponse = `Last voice expense has been reversed.`;
    }
  } else {
    throw validationError("This voice command cannot be executed as a financial transaction");
  }

  // Record explicit VOICE_COMMAND_EXECUTED audit trail linking spoken command to financial entity
  await prisma.$transaction(async (tx) => {
    await recordAuditLog(tx, {
      storeId: auth.storeId,
      actorUserId: auth.userId,
      action: "VOICE_COMMAND_EXECUTED",
      entityType: executedEntityType ?? "VOICE",
      entityId: executedEntityId ?? log.id,
      reason: log.transcript,
      afterJson: {
        voiceLogId: log.id,
        locale: log.locale,
        intent,
        summary,
        idempotencyKey,
      },
      ipAddress,
    });

    await tx.voiceCommandLog.update({
      where: { id: log.id },
      data: {
        status: "EXECUTED",
        resolvedSummary: summary,
        executedEntityType,
        executedEntityId,
        spokenResponse,
      },
    });
  });

  return {
    voiceLogId: log.id,
    status: "EXECUTED",
    executedEntityType,
    executedEntityId,
    spokenResponse,
    summary,
    canUndo,
    data,
  };
}

export async function listVoiceHistory(storeId: string, limit = 30) {
  const rows = await prisma.voiceCommandLog.findMany({
    where: { storeId },
    orderBy: [{ createdAt: "desc" }],
    take: Math.min(100, Math.max(1, limit)),
    include: { actor: { select: { fullName: true } } },
  });

  return rows.map((r) => ({
    id: r.id,
    locale: r.locale,
    transcript: r.transcript,
    confidence: r.recognitionConfidence !== null ? Number(r.recognitionConfidence) : null,
    intent: r.detectedIntent,
    status: r.status,
    resolvedSummary: r.resolvedSummary,
    executedEntityType: r.executedEntityType,
    executedEntityId: r.executedEntityId,
    spokenResponse: r.spokenResponse,
    actorName: r.actor.fullName,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function cancelExecutedVoiceEntity(params: {
  auth: AuthContext;
  voiceLogId: string;
  idempotencyKey: string;
  ipAddress?: string | null;
}) {
  const syntheticLog = await prisma.voiceCommandLog.create({
    data: {
      storeId: params.auth.storeId,
      actorUserId: params.auth.userId,
      locale: "en-IN",
      transcript: `Undo voice entry ${params.voiceLogId}`,
      detectedIntent: "CANCEL_LAST",
      status: "AWAITING_CONFIRMATION",
    },
  });

  const target = await prisma.voiceCommandLog.findFirst({
    where: { id: params.voiceLogId, storeId: params.auth.storeId, status: "EXECUTED" },
  });
  if (!target || !target.executedEntityId) {
    throw notFoundError("Executed voice transaction not found");
  }

  let data: unknown = null;
  let entityType = "";
  if (target.executedEntityType === "SALE") {
    if (!hasPermission(params.auth.role, "pos:void_sale")) {
      throw forbiddenError("Manager or Owner permission required to void a completed sale");
    }
    const res = await voidCompletedSale({
      storeId: params.auth.storeId,
      saleId: target.executedEntityId,
      actorUserId: params.auth.userId,
      idempotencyKey: params.idempotencyKey,
      reason: `[Kirana Voice Undo] Reversed "${target.transcript}"`,
      ipAddress: params.ipAddress,
    });
    data = res.data;
    entityType = "SALE_VOID";
  } else if (target.executedEntityType === "EXPENSE") {
    assertPermission(params.auth.role, "expense:write");
    const res = await voidExpense({
      storeId: params.auth.storeId,
      expenseId: target.executedEntityId,
      actorUserId: params.auth.userId,
      idempotencyKey: params.idempotencyKey,
      reason: `[Kirana Voice Undo] Reversed "${target.transcript}"`,
    });
    data = res.data;
    entityType = "EXPENSE_VOID";
  } else {
    throw businessRuleError("CONFLICT", "Only voice Sales and Expenses can be auto-undone here; use reversal workflows for other entries.");
  }

  const spoken = `Reversed ${target.resolvedSummary ?? "voice transaction"}.`;
  await prisma.$transaction(async (tx) => {
    await recordAuditLog(tx, {
      storeId: params.auth.storeId,
      actorUserId: params.auth.userId,
      action: "VOICE_COMMAND_EXECUTED",
      entityType,
      entityId: target.executedEntityId!,
      reason: target.transcript,
      afterJson: { undoneVoiceLogId: target.id },
      ipAddress: params.ipAddress,
    });
    await tx.voiceCommandLog.update({
      where: { id: syntheticLog.id },
      data: {
        status: "EXECUTED",
        executedEntityType: entityType,
        executedEntityId: target.executedEntityId,
        resolvedSummary: spoken,
        spokenResponse: spoken,
      },
    });
  });

  return {
    voiceLogId: syntheticLog.id,
    status: "EXECUTED" as const,
    spokenResponse: spoken,
    data,
    keyUsed: randomUUID(),
  };
}
