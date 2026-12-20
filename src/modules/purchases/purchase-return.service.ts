import type Decimal from "decimal.js";
import { prisma } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import {
  businessRuleError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import { convertToBaseQty, roundConversionFactor } from "@/modules/catalog/units";
import {
  deductStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";
import type { CreatePurchaseReturnInput } from "@/modules/purchases/purchase.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";
import {
  appendSupplierLedgerAndUpdateBalance,
  lockSupplierRow,
} from "@/modules/suppliers/supplier.service";

interface LockedPurchaseRow {
  id: string;
  purchaseNumber: string;
  supplierId: string;
  balanceDue: Decimal.Value;
  status: string;
}

export async function createPurchaseReturn(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreatePurchaseReturnInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/purchase-returns",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const purchaseRows = await tx.$queryRaw<LockedPurchaseRow[]>`
          SELECT "id", "purchaseNumber", "supplierId", "balanceDue", "status"
          FROM "Purchase"
          WHERE "id" = ${input.purchaseId}::uuid
            AND "storeId" = ${storeId}::uuid
          FOR UPDATE
        `;

        const purchase = purchaseRows[0];
        if (!purchase) {
          throw notFoundError("Purchase invoice not found");
        }
        if (purchase.status === "VOIDED") {
          throw businessRuleError("CONFLICT", "Cannot return items from a voided purchase");
        }

        const [store, supplier, purchaseItems] = await Promise.all([
          tx.store.findUniqueOrThrow({
            where: { id: storeId },
            select: { gstRegistrationType: true },
          }),
          lockSupplierRow(tx, storeId, purchase.supplierId),
          tx.purchaseItem.findMany({
            where: { purchaseId: purchase.id },
            include: {
              product: {
                select: {
                  id: true,
                  name: true,
                  productUnits: { select: { unitId: true, factorToBase: true } },
                },
              },
              inventoryBatches: {
                where: { remainingQty: { gt: 0 } },
                orderBy: [{ createdAt: "asc" }],
                select: { id: true, remainingQty: true },
              },
            },
          }),
        ]);

        const itemMap = new Map(purchaseItems.map((it) => [it.id, it]));
        const seenItemIds = new Set<string>();

        const preparedLines: Array<{
          purchaseItem: (typeof purchaseItems)[number];
          returnBaseQty: Decimal;
          returnTaxable: Decimal;
          returnTax: Decimal;
          returnLineTotal: Decimal;
          explicitBatchId: string | null;
          unitIdForDisplay: string;
          unitQtyForDisplay: Decimal;
          factorForDisplay: Decimal;
        }> = [];

        for (const reqItem of input.items) {
          if (seenItemIds.has(reqItem.purchaseItemId)) {
            throw validationError("Duplicate purchaseItemId in purchase return request");
          }
          seenItemIds.add(reqItem.purchaseItemId);

          const pItem = itemMap.get(reqItem.purchaseItemId);
          if (!pItem) {
            throw notFoundError("Purchase line item was not found on this invoice");
          }

          const unitId = reqItem.unitId ?? pItem.unitId;
          const unitLink = pItem.product.productUnits.find((pu) => pu.unitId === unitId);
          if (!unitLink) {
            throw validationError(`Unit is not configured for "${pItem.product.name}"`);
          }

          const factor = roundConversionFactor(unitLink.factorToBase);
          const displayQty = roundQty(reqItem.qty);
          const returnBaseQty = convertToBaseQty(displayQty, factor);

          const alreadyReturned = roundQty(pItem.returnedBaseQty);
          const purchasedBase = roundQty(pItem.baseQty);
          const maxReturnable = roundQty(purchasedBase.minus(alreadyReturned));

          if (returnBaseQty.greaterThan(maxReturnable)) {
            throw businessRuleError(
              "RETURN_QTY_EXCEEDED",
              `Cannot return ${formatFixedQty(returnBaseQty)} base units of "${pItem.product.name}"; only ${formatFixedQty(maxReturnable)} returnable`,
            );
          }

          const ratio = returnBaseQty.dividedBy(purchasedBase);
          const returnTaxable = roundMoney(toDecimal(pItem.taxableAmount).times(ratio));
          const returnTax = roundMoney(toDecimal(pItem.taxAmount).times(ratio));
          const returnLineTotal = roundMoney(returnTaxable.plus(returnTax));

          let explicitBatchId = reqItem.batchId ?? null;
          if (!explicitBatchId && pItem.inventoryBatches.length === 1) {
            const linkedBatch = pItem.inventoryBatches[0]!;
            if (roundQty(linkedBatch.remainingQty).greaterThanOrEqualTo(returnBaseQty)) {
              explicitBatchId = linkedBatch.id;
            }
          }

          preparedLines.push({
            purchaseItem: pItem,
            returnBaseQty,
            returnTaxable,
            returnTax,
            returnLineTotal,
            explicitBatchId,
            unitIdForDisplay: unitId,
            unitQtyForDisplay: displayQty,
            factorForDisplay: factor,
          });
        }

        const totalTaxable = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.returnTaxable), new KiranaDecimal(0)),
        );
        const totalTax = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.returnTax), new KiranaDecimal(0)),
        );
        const totalAmount = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.returnLineTotal), new KiranaDecimal(0)),
        );

        if (
          input.settlementMode === "REDUCE_PAYABLE" &&
          totalAmount.greaterThan(supplier.currentPayableBalance)
        ) {
          throw businessRuleError(
            "NEGATIVE_BALANCE_NOT_ALLOWED",
            `Return credit ₹${formatFixedMoney(totalAmount)} exceeds supplier payable ₹${formatFixedMoney(supplier.currentPayableBalance)}; use Cash Refund or Bank Refund instead`,
          );
        }

        // Pre-lock InventoryBalance rows in ascending productId order
        const uniqueProductIds = Array.from(
          new Set(preparedLines.map((l) => l.purchaseItem.productId)),
        ).sort((a, b) => a.localeCompare(b));
        for (const pid of uniqueProductIds) {
          await lockAndEnsureInventoryBalance(tx, storeId, pid);
        }

        const returnDate = new Date();
        const returnNumber = await nextDocumentNumber(tx, storeId, "PUR_RET", returnDate);

        const createdReturn = await tx.purchaseReturn.create({
          data: {
            storeId,
            returnNumber,
            purchaseId: purchase.id,
            supplierId: supplier.id,
            returnDate,
            totalTaxable,
            totalTax,
            totalAmount,
            settlementMode: input.settlementMode,
            reason: input.reason,
            createdByUserId: actorUserId,
          },
        });

        let totalInventoryCredited = new KiranaDecimal(0);
        const returnItemsCreated = [];

        for (const line of preparedLines) {
          const stockResult = await deductStock(tx, {
            storeId,
            productId: line.purchaseItem.productId,
            movementType: "PURCHASE_RETURN",
            qtyBase: line.returnBaseQty,
            displayUnitId: line.unitIdForDisplay,
            displayQty: line.unitQtyForDisplay,
            conversionFactor: line.factorForDisplay,
            referenceType: "PURCHASE_RETURN",
            referenceId: createdReturn.id,
            reason: `Purchase return ${returnNumber}: ${input.reason}`,
            actorUserId,
            explicitBatchId: line.explicitBatchId,
          });

          const invCreditedForLine = stockResult.totalCostDelta.abs();
          totalInventoryCredited = roundMoney(totalInventoryCredited.plus(invCreditedForLine));

          const unitCostForItem = line.returnBaseQty.greaterThan(0)
            ? roundCost(invCreditedForLine.dividedBy(line.returnBaseQty))
            : roundCost(0);

          const retItem = await tx.purchaseReturnItem.create({
            data: {
              purchaseReturnId: createdReturn.id,
              purchaseItemId: line.purchaseItem.id,
              productId: line.purchaseItem.productId,
              batchId: stockResult.batchIds[0] ?? null,
              baseQty: line.returnBaseQty,
              unitCost: unitCostForItem,
              taxAmount: line.returnTax,
              lineTotal: line.returnLineTotal,
            },
          });
          returnItemsCreated.push(retItem);

          const newReturnedBaseQty = roundQty(
            toDecimal(line.purchaseItem.returnedBaseQty).plus(line.returnBaseQty),
          );
          await tx.purchaseItem.update({
            where: { id: line.purchaseItem.id },
            data: { returnedBaseQty: newReturnedBaseQty },
          });
          line.purchaseItem.returnedBaseQty =
            newReturnedBaseQty as unknown as typeof line.purchaseItem.returnedBaseQty;
        }

        // Determine updated purchase status across all invoice items
        const allItemsReturned = purchaseItems.every((it) =>
          roundQty(it.returnedBaseQty).greaterThanOrEqualTo(roundQty(it.baseQty)),
        );

        let updatedBalanceDue = roundMoney(purchase.balanceDue);
        let supplierBalanceAfter = supplier.currentPayableBalance;

        if (input.settlementMode === "REDUCE_PAYABLE") {
          const invoiceReduction = totalAmount.greaterThan(updatedBalanceDue)
            ? updatedBalanceDue
            : totalAmount;
          updatedBalanceDue = roundMoney(updatedBalanceDue.minus(invoiceReduction));

          const ledger = await appendSupplierLedgerAndUpdateBalance(tx, {
            storeId,
            supplierId: supplier.id,
            entryType: "RETURN_DEBIT",
            referenceType: "PURCHASE_RETURN",
            referenceId: createdReturn.id,
            debitAmount: totalAmount,
            entryDate: returnDate,
            notes: `Purchase return ${returnNumber} (${purchase.purchaseNumber})`,
            actorUserId,
          });
          supplierBalanceAfter = ledger.balanceAfter;
        } else {
          await recordCashbookEntry(tx, {
            storeId,
            paymentChannel: input.settlementMode === "CASH_REFUND" ? "CASH" : "BANK_TRANSFER",
            direction: "IN",
            entryType: "PURCHASE_REFUND",
            amount: totalAmount,
            referenceType: "PURCHASE_RETURN",
            referenceId: createdReturn.id,
            entryDate: returnDate,
            actorUserId,
            notes: `Refund from ${supplier.name} (${returnNumber})`,
          });
        }

        await tx.purchase.update({
          where: { id: purchase.id },
          data: {
            balanceDue: updatedBalanceDue,
            status: allItemsReturned ? "RETURNED" : "PARTIALLY_RETURNED",
          },
        });

        // Build balanced GL entry preserving Inventory Asset (1300) and Accounts Payable (2000)
        const glLines: Array<{
          accountCode: string;
          debitAmount?: DecimalInput;
          creditAmount?: DecimalInput;
          memo?: string;
        }> = [];

        if (totalAmount.greaterThan(0)) {
          const debitCode =
            input.settlementMode === "REDUCE_PAYABLE"
              ? "2000"
              : input.settlementMode === "CASH_REFUND"
                ? "1000"
                : "1010";
          glLines.push({
            accountCode: debitCode,
            debitAmount: totalAmount,
            memo: `${returnNumber} supplier debit/refund`,
          });
        }

        if (totalInventoryCredited.greaterThan(0)) {
          glLines.push({
            accountCode: "1300",
            creditAmount: totalInventoryCredited,
            memo: `${returnNumber} inventory returned`,
          });
        }

        const itcReversal =
          store.gstRegistrationType === "REGULAR" && totalTax.greaterThan(0)
            ? totalTax
            : roundMoney(0);

        if (itcReversal.greaterThan(0)) {
          glLines.push({
            accountCode: "1400",
            creditAmount: itcReversal,
            memo: `${returnNumber} GST ITC reversal`,
          });
        }

        const totalCreditsSoFar = roundMoney(totalInventoryCredited.plus(itcReversal));
        const variance = roundMoney(totalAmount.minus(totalCreditsSoFar));

        if (variance.greaterThan(0)) {
          glLines.push({
            accountCode: "6100",
            creditAmount: variance,
            memo: `${returnNumber} cost/freight return variance`,
          });
        } else if (variance.isNegative()) {
          glLines.push({
            accountCode: "6100",
            debitAmount: variance.abs(),
            memo: `${returnNumber} cost/freight return variance`,
          });
        }

        let journalEntryNumber: string | null = null;
        if (glLines.length >= 2) {
          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "PURCHASE_RETURN",
            sourceId: createdReturn.id,
            entryDate: returnDate,
            description: `Purchase return ${returnNumber} against ${purchase.purchaseNumber}`,
            lines: glLines,
          });
          journalEntryNumber = jrn.entryNumber;
        }

        return {
          id: createdReturn.id,
          returnNumber: createdReturn.returnNumber,
          purchaseId: purchase.id,
          purchaseNumber: purchase.purchaseNumber,
          purchaseStatusAfter: allItemsReturned ? "RETURNED" : "PARTIALLY_RETURNED",
          settlementMode: createdReturn.settlementMode,
          totalTaxable: formatFixedMoney(totalTaxable),
          totalTax: formatFixedMoney(totalTax),
          totalAmount: formatFixedMoney(totalAmount),
          supplierBalanceAfter: formatFixedMoney(supplierBalanceAfter),
          journalEntryNumber,
          items: returnItemsCreated.map((it) => ({
            id: it.id,
            purchaseItemId: it.purchaseItemId,
            productId: it.productId,
            baseQty: formatFixedQty(it.baseQty),
            lineTotal: formatFixedMoney(it.lineTotal),
          })),
        };
      },
    });
  });
}
