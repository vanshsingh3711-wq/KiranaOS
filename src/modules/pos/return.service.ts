import type Decimal from "decimal.js";
import { prisma } from "@/shared/db/prisma";
import {
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundMoney,
  roundQty,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import {
  businessRuleError,
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import { convertToBaseQty, roundConversionFactor } from "@/modules/catalog/units";
import {
  appendCustomerLedgerAndUpdateBalance,
  lockCustomerRow,
} from "@/modules/customers/customer.service";
import {
  increaseStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";
import type { CreateSalesReturnInput } from "@/modules/pos/sale.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";

export async function createSalesReturn(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateSalesReturnInput;
  ipAddress?: string | null;
}) {
  const { storeId, actorUserId, idempotencyKey, input, ipAddress } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/sales-returns",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const saleRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT "id", "status" FROM "Sale"
          WHERE "id" = ${input.originalSaleId}::uuid AND "storeId" = ${storeId}::uuid
          FOR UPDATE
        `;
        const lockedSale = saleRows[0];
        if (!lockedSale) {
          throw notFoundError("Original sale invoice was not found");
        }
        if (lockedSale.status !== "COMPLETED" && lockedSale.status !== "PARTIALLY_RETURNED") {
          throw conflictError(
            "CONFLICT",
            `Cannot process sales return for sale in status ${lockedSale.status}`,
          );
        }

        const sale = await tx.sale.findUniqueOrThrow({
          where: { id: lockedSale.id },
          include: {
            items: {
              include: {
                product: {
                  select: {
                    id: true,
                    name: true,
                    productUnits: { select: { unitId: true, factorToBase: true } },
                  },
                },
              },
            },
          },
        });

        const itemMap = new Map(sale.items.map((it) => [it.id, it]));
        const seenIds = new Set<string>();

        const preparedLines: Array<{
          saleItem: (typeof sale.items)[number];
          returnBaseQty: Decimal;
          taxableAmount: Decimal;
          taxAmount: Decimal;
          lineRefundTotal: Decimal;
          cogsReversed: Decimal;
          unitIdForDisplay: string;
          unitQtyForDisplay: Decimal;
          factorForDisplay: Decimal;
        }> = [];

        for (const reqItem of input.items) {
          if (seenIds.has(reqItem.saleItemId)) {
            throw validationError("Duplicate saleItemId in sales return request");
          }
          seenIds.add(reqItem.saleItemId);

          const sItem = itemMap.get(reqItem.saleItemId);
          if (!sItem) {
            throw notFoundError("Sale item was not found on original invoice");
          }

          const unitId = reqItem.unitId ?? sItem.unitId;
          const unitLink = sItem.product.productUnits.find((pu) => pu.unitId === unitId);
          if (!unitLink) {
            throw validationError(`Unit is not configured for "${sItem.productNameSnapshot}"`);
          }

          const factor = roundConversionFactor(unitLink.factorToBase);
          const displayQty = roundQty(reqItem.qty);
          const returnBaseQty = convertToBaseQty(displayQty, factor);

          const soldBase = roundQty(sItem.baseQty);
          const alreadyReturned = roundQty(sItem.returnedBaseQty);
          const maxReturnable = roundQty(soldBase.minus(alreadyReturned));

          if (returnBaseQty.greaterThan(maxReturnable)) {
            throw businessRuleError(
              "RETURN_QTY_EXCEEDED",
              `Cannot return ${formatFixedQty(returnBaseQty)} base units of "${sItem.productNameSnapshot}"; remaining returnable is ${formatFixedQty(maxReturnable)}`,
            );
          }

          const ratio = returnBaseQty.dividedBy(soldBase);
          const taxableAmount = roundMoney(toDecimal(sItem.taxableAmount).times(ratio));
          const taxAmount = roundMoney(toDecimal(sItem.taxAmount).times(ratio));
          const lineRefundTotal = roundMoney(taxableAmount.plus(taxAmount));
          const cogsReversed = roundMoney(toDecimal(sItem.cogsTotal).times(ratio));

          preparedLines.push({
            saleItem: sItem,
            returnBaseQty,
            taxableAmount,
            taxAmount,
            lineRefundTotal,
            cogsReversed,
            unitIdForDisplay: unitId,
            unitQtyForDisplay: displayQty,
            factorForDisplay: factor,
          });
        }

        const totalTaxable = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.taxableAmount), new KiranaDecimal(0)),
        );
        const totalTax = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.taxAmount), new KiranaDecimal(0)),
        );
        const totalRefundAmount = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.lineRefundTotal), new KiranaDecimal(0)),
        );
        const totalCogsReversed = roundMoney(
          preparedLines.reduce((acc, l) => acc.plus(l.cogsReversed), new KiranaDecimal(0)),
        );

        let customerRecord: Awaited<ReturnType<typeof lockCustomerRow>> | null = null;
        if (sale.customerId) {
          customerRecord = await lockCustomerRow(tx, storeId, sale.customerId);
        }

        if (input.refundMode === "REDUCE_UDHAAR") {
          if (!customerRecord) {
            throw validationError("Walk-in sales cannot use REDUCE_UDHAAR; use CASH or UPI refund");
          }
          if (totalRefundAmount.greaterThan(customerRecord.currentBalance)) {
            throw businessRuleError(
              "NEGATIVE_BALANCE_NOT_ALLOWED",
              `Refund ₹${formatFixedMoney(totalRefundAmount)} exceeds customer Udhaar balance ₹${formatFixedMoney(customerRecord.currentBalance)}; refund excess in Cash or UPI`,
            );
          }
        }

        if (input.refundMode === "EXCHANGE_CREDIT" && !customerRecord) {
          throw validationError(
            "EXCHANGE_CREDIT requires a registered customer account; attach a customer or use Cash/UPI refund",
          );
        }

        // Pre-lock InventoryBalance rows in ascending productId order
        const uniqueProductIds = Array.from(
          new Set(preparedLines.map((l) => l.saleItem.productId)),
        ).sort((a, b) => a.localeCompare(b));
        for (const pid of uniqueProductIds) {
          await lockAndEnsureInventoryBalance(tx, storeId, pid);
        }

        const returnDate = new Date();
        const returnNumber = await nextDocumentNumber(tx, storeId, "SALE_RET", returnDate);

        const createdReturn = await tx.salesReturn.create({
          data: {
            storeId,
            returnNumber,
            originalSaleId: sale.id,
            customerId: sale.customerId,
            returnDate,
            taxableAmount: totalTaxable,
            taxAmount: totalTax,
            totalRefundAmount,
            totalCogsReversed,
            refundMode: input.refundMode,
            reason: input.reason,
            processedByUserId: actorUserId,
          },
        });

        const returnItemsCreated = [];
        for (const line of preparedLines) {
          await increaseStock(tx, {
            storeId,
            productId: line.saleItem.productId,
            movementType: "SALE_RETURN",
            qtyBase: line.returnBaseQty,
            unitCostBase: line.saleItem.wacCostPerBaseUnit,
            totalCostOverride: line.cogsReversed,
            displayUnitId: line.unitIdForDisplay,
            displayQty: line.unitQtyForDisplay,
            conversionFactor: line.factorForDisplay,
            referenceType: "SALE_RETURN",
            referenceId: createdReturn.id,
            reason: `Sales return ${returnNumber} against ${sale.invoiceNumber}: ${input.reason}`,
            actorUserId,
          });

          const rItem = await tx.salesReturnItem.create({
            data: {
              salesReturnId: createdReturn.id,
              saleItemId: line.saleItem.id,
              productId: line.saleItem.productId,
              baseQty: line.returnBaseQty,
              wacCostPerBaseUnit: line.saleItem.wacCostPerBaseUnit,
              cogsReversed: line.cogsReversed,
              taxableAmount: line.taxableAmount,
              taxAmount: line.taxAmount,
              lineRefundTotal: line.lineRefundTotal,
            },
          });
          returnItemsCreated.push(rItem);

          const nextReturned = roundQty(
            toDecimal(line.saleItem.returnedBaseQty).plus(line.returnBaseQty),
          );
          await tx.saleItem.update({
            where: { id: line.saleItem.id },
            data: { returnedBaseQty: nextReturned },
          });
          line.saleItem.returnedBaseQty =
            nextReturned as unknown as typeof line.saleItem.returnedBaseQty;
        }

        const allReturned = sale.items.every((it) =>
          roundQty(it.returnedBaseQty).greaterThanOrEqualTo(roundQty(it.baseQty)),
        );
        const nextSaleStatus = allReturned ? "RETURNED" : "PARTIALLY_RETURNED";

        await tx.sale.update({
          where: { id: sale.id },
          data: { status: nextSaleStatus },
        });

        let customerBalanceAfter: string | null = null;
        if (
          (input.refundMode === "REDUCE_UDHAAR" || input.refundMode === "EXCHANGE_CREDIT") &&
          customerRecord
        ) {
          const ledger = await appendCustomerLedgerAndUpdateBalance(tx, {
            storeId,
            customerId: customerRecord.id,
            entryType: "RETURN_CREDIT",
            referenceType: "SALE_RETURN",
            referenceId: createdReturn.id,
            creditAmount: totalRefundAmount,
            entryDate: returnDate,
            notes: `${input.refundMode} return ${returnNumber} (${sale.invoiceNumber})`,
            actorUserId,
          });
          customerBalanceAfter = formatFixedMoney(ledger.balanceAfter);
        } else {
          await recordCashbookEntry(tx, {
            storeId,
            paymentChannel: input.refundMode === "CASH" ? "CASH" : "UPI",
            direction: "OUT",
            entryType: "SALE_REFUND",
            amount: totalRefundAmount,
            referenceType: "SALE_RETURN",
            referenceId: createdReturn.id,
            entryDate: returnDate,
            actorUserId,
            notes: `Sales return refund ${returnNumber}`,
          });
        }

        // GL Posting: DR 4100 Sales Returns + DR 2100 GST Output / CR Cash/UPI/1200 + DR 1300 / CR 5000
        const glLines: Array<{
          accountCode: string;
          debitAmount?: DecimalInput;
          creditAmount?: DecimalInput;
          memo?: string;
        }> = [];

        if (totalTaxable.greaterThan(0)) {
          glLines.push({
            accountCode: "4100",
            debitAmount: totalTaxable,
            memo: `${returnNumber} sales returns & allowances`,
          });
        }
        if (totalTax.greaterThan(0)) {
          glLines.push({
            accountCode: "2100",
            debitAmount: totalTax,
            memo: `${returnNumber} GST output reversal`,
          });
        }

        const creditCode =
          input.refundMode === "CASH"
            ? "1000"
            : input.refundMode === "UPI"
              ? "1010"
              : "1200";
        if (totalRefundAmount.greaterThan(0)) {
          glLines.push({
            accountCode: creditCode,
            creditAmount: totalRefundAmount,
            memo: `${returnNumber} ${input.refundMode}`,
          });
        }

        if (totalCogsReversed.greaterThan(0)) {
          glLines.push(
            {
              accountCode: "1300",
              debitAmount: totalCogsReversed,
              memo: `${returnNumber} stock restored`,
            },
            {
              accountCode: "5000",
              creditAmount: totalCogsReversed,
              memo: `${returnNumber} COGS reversed`,
            },
          );
        }

        let journalEntryNumber: string | null = null;
        if (glLines.length >= 2) {
          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "SALE_RETURN",
            sourceId: createdReturn.id,
            entryDate: returnDate,
            description: `Sales return ${returnNumber} against ${sale.invoiceNumber}`,
            lines: glLines,
          });
          journalEntryNumber = jrn.entryNumber;
        }

        await recordAuditLog(tx, {
          storeId,
          actorUserId,
          action: "SALE_RETURNED",
          entityType: "SalesReturn",
          entityId: createdReturn.id,
          beforeJson: {
            originalSale: sale.invoiceNumber,
            previousStatus: lockedSale.status,
          },
          afterJson: {
            returnNumber,
            totalRefundAmount: formatFixedMoney(totalRefundAmount),
            refundMode: input.refundMode,
            newSaleStatus: nextSaleStatus,
            journalEntryNumber,
          },
          reason: input.reason,
          ipAddress: ipAddress ?? null,
        });

        return {
          id: createdReturn.id,
          returnNumber,
          originalSaleId: sale.id,
          originalInvoiceNumber: sale.invoiceNumber,
          saleStatusAfter: nextSaleStatus,
          refundMode: input.refundMode,
          taxableAmount: formatFixedMoney(totalTaxable),
          taxAmount: formatFixedMoney(totalTax),
          totalRefundAmount: formatFixedMoney(totalRefundAmount),
          totalCogsReversed: formatFixedMoney(totalCogsReversed),
          customerBalanceAfter,
          journalEntryNumber,
          items: returnItemsCreated.map((it) => ({
            id: it.id,
            saleItemId: it.saleItemId,
            productId: it.productId,
            baseQty: formatFixedQty(it.baseQty),
            lineRefundTotal: formatFixedMoney(it.lineRefundTotal),
          })),
        };
      },
    });
  });
}
