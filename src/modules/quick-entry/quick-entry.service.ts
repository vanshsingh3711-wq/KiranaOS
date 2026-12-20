import { z } from "zod";
import { DomainError } from "@/shared/errors/domain-error";
import { assertPermission, hasPermission } from "@/modules/auth/permissions";
import type { AuthContext } from "@/modules/auth/session";
import { recordCustomerPaymentSchema } from "@/modules/customers/customer.schema";
import { recordCustomerPayment } from "@/modules/customers/payment.service";
import { createExpenseSchema } from "@/modules/expenses/expense.schema";
import { createExpense } from "@/modules/expenses/expense.service";
import { stockAdjustmentSchema } from "@/modules/inventory/inventory.schema";
import { recordStockAdjustment } from "@/modules/inventory/inventory.service";
import { createSaleSchema } from "@/modules/pos/sale.schema";
import { createSale } from "@/modules/pos/sale.service";
import { createPurchaseSchema } from "@/modules/purchases/purchase.schema";
import { createPurchaseReceipt } from "@/modules/purchases/purchase.service";

export const quickBatchOperationSchema = z.discriminatedUnion("kind", [
  z.object({
    clientOpId: z.string().trim().min(1).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
    kind: z.literal("SALE"),
    payload: createSaleSchema,
  }),
  z.object({
    clientOpId: z.string().trim().min(1).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
    kind: z.literal("PURCHASE"),
    payload: createPurchaseSchema,
  }),
  z.object({
    clientOpId: z.string().trim().min(1).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
    kind: z.literal("EXPENSE"),
    payload: createExpenseSchema,
  }),
  z.object({
    clientOpId: z.string().trim().min(1).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
    kind: z.literal("REPAYMENT"),
    customerId: z.string().uuid(),
    payload: recordCustomerPaymentSchema,
  }),
  z.object({
    clientOpId: z.string().trim().min(1).max(64),
    idempotencyKey: z.string().trim().min(8).max(128),
    kind: z.literal("STOCK_ADJUSTMENT"),
    payload: stockAdjustmentSchema,
  }),
]);

export const quickBatchRequestSchema = z.object({
  operations: z.array(quickBatchOperationSchema).min(1).max(50),
});

export interface QuickBatchItemResult {
  clientOpId: string;
  kind: z.infer<typeof quickBatchOperationSchema>["kind"];
  status: "SUCCESS" | "FAILED";
  entityType?: "SALE" | "PURCHASE" | "EXPENSE" | "CUSTOMER_PAYMENT" | "STOCK_ADJUSTMENT";
  entityId?: string;
  documentNumber?: string | null;
  summary?: string;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Executes an accumulated batch of Quick Entry operations strictly through the existing
 * core domain services. Each operation uses its own client idempotencyKey and PostgreSQL
 * ACID transaction so retries never duplicate posted entries.
 */
export async function executeQuickEntryBatch(params: {
  auth: AuthContext;
  ipAddress?: string | null;
  baseUrl?: string;
  operations: Array<z.infer<typeof quickBatchOperationSchema>>;
}): Promise<{
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  results: QuickBatchItemResult[];
}> {
  const { auth, ipAddress, baseUrl, operations } = params;
  const results: QuickBatchItemResult[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const op of operations) {
    try {
      if (op.kind === "SALE") {
        assertPermission(auth.role, "pos:sell");
        if (Number(op.payload.creditAmount || 0) > 0 && !op.payload.customerId) {
          throw new DomainError(
            "VALIDATION_ERROR",
            "Select a customer before posting a Quick Udhaar sale",
            400,
          );
        }
        const res = await createSale({
          storeId: auth.storeId,
          actorUserId: auth.userId,
          idempotencyKey: op.idempotencyKey,
          input: op.payload,
          ipAddress,
          baseUrl,
        });
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "SUCCESS",
          entityType: "SALE",
          entityId: res.data.id,
          documentNumber: res.data.invoiceNumber,
          summary: `${res.data.invoiceNumber || "Bill"} — ₹${res.data.grandTotal}`,
        });
        succeededCount += 1;
      } else if (op.kind === "PURCHASE") {
        assertPermission(auth.role, "purchase:write");
        const res = await createPurchaseReceipt({
          storeId: auth.storeId,
          actorUserId: auth.userId,
          idempotencyKey: op.idempotencyKey,
          input: op.payload,
        });
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "SUCCESS",
          entityType: "PURCHASE",
          entityId: res.data.id,
          documentNumber: res.data.purchaseNumber,
          summary: `${res.data.purchaseNumber} — ₹${res.data.grandTotal}`,
        });
        succeededCount += 1;
      } else if (op.kind === "EXPENSE") {
        assertPermission(auth.role, "expense:write");
        const res = await createExpense({
          storeId: auth.storeId,
          actorUserId: auth.userId,
          idempotencyKey: op.idempotencyKey,
          input: op.payload,
        });
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "SUCCESS",
          entityType: "EXPENSE",
          entityId: res.data.id,
          documentNumber: res.data.expenseNumber,
          summary: `${res.data.expenseNumber} — ₹${res.data.amount}`,
        });
        succeededCount += 1;
      } else if (op.kind === "REPAYMENT") {
        assertPermission(auth.role, "customer:read_write");
        const res = await recordCustomerPayment({
          storeId: auth.storeId,
          customerId: op.customerId,
          actorUserId: auth.userId,
          idempotencyKey: op.idempotencyKey,
          input: op.payload,
          baseUrl,
        });
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "SUCCESS",
          entityType: "CUSTOMER_PAYMENT",
          entityId: res.data.id,
          documentNumber: res.data.receiptNumber,
          summary: `${res.data.receiptNumber} — ₹${res.data.amount}`,
        });
        succeededCount += 1;
      } else {
        assertPermission(auth.role, "inventory:adjust");
        const res = await recordStockAdjustment({
          storeId: auth.storeId,
          actorUserId: auth.userId,
          idempotencyKey: op.idempotencyKey,
          canViewCost: hasPermission(auth.role, "product:view_cost"),
          ipAddress,
          input: op.payload,
        });
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "SUCCESS",
          entityType: "STOCK_ADJUSTMENT",
          entityId: res.data.referenceId,
          documentNumber: res.data.journalEntryNumber,
          summary: `${res.data.productName} (${res.data.qtyDeltaBase})`,
        });
        succeededCount += 1;
      }
    } catch (err) {
      failedCount += 1;
      if (err instanceof DomainError) {
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "FAILED",
          errorCode: err.code,
          errorMessage: err.message,
        });
      } else {
        results.push({
          clientOpId: op.clientOpId,
          kind: op.kind,
          status: "FAILED",
          errorCode: "INTERNAL_ERROR",
          errorMessage: err instanceof Error ? err.message : "Transaction failed",
        });
      }
    }
  }

  return {
    totalCount: operations.length,
    succeededCount,
    failedCount,
    results,
  };
}
