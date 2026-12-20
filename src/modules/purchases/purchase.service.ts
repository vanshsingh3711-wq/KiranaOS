import type { GstRegistrationType, Prisma } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma } from "@/shared/db/prisma";
import {
  allocateProportional,
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundCost,
  roundMoney,
  roundPct,
  roundQty,
  sumMoney,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import {
  conflictError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { getAccountBalance, postJournalEntry } from "@/modules/accounting/accounting.service";
import { convertToBaseQty, roundConversionFactor } from "@/modules/catalog/units";
import { parseExpiryDateOrNull } from "@/modules/inventory/batch.service";
import {
  increaseStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";
import type {
  CreatePurchaseInput,
  ListPurchasesQuery,
} from "@/modules/purchases/purchase.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";
import { postSupplierPaymentInsideTx } from "@/modules/suppliers/supplier-payment.service";
import {
  appendSupplierLedgerAndUpdateBalance,
  lockSupplierRow,
} from "@/modules/suppliers/supplier.service";

export interface RawPurchaseLineCalcInput {
  unitQty: DecimalInput;
  conversionFactor: DecimalInput;
  unitPrice: DecimalInput;
  discountAmount: DecimalInput;
  gstRate: DecimalInput;
}

export interface ComputedPurchaseLine {
  unitQty: Decimal;
  conversionFactor: Decimal;
  baseQty: Decimal;
  unitPrice: Decimal;
  discountAmount: Decimal;
  gstRate: Decimal;
  taxableAmount: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal;
  allocatedFreight: Decimal;
  inventoryAssetCost: Decimal;
  claimableInputTax: Decimal;
  effectiveBaseUnitCost: Decimal;
}

/**
 * Pure calculation helper computing decimal-safe Purchase lines, proportional freight allocation,
 * GST Input Tax Credit vs capitalization per store GST mode, and effective base unit cost for WAC.
 */
export function computePurchaseReceiptLines(params: {
  gstRegistrationType: GstRegistrationType;
  freightCharges: DecimalInput;
  lines: ReadonlyArray<RawPurchaseLineCalcInput>;
}): {
  lines: ComputedPurchaseLine[];
  subtotalTaxable: Decimal;
  totalDiscount: Decimal;
  totalTax: Decimal;
  freightCharges: Decimal;
  grandTotal: Decimal;
  totalInventoryAssetDebit: Decimal;
  totalInputGstDebit: Decimal;
} {
  const freight = roundMoney(params.freightCharges);
  if (freight.isNegative()) {
    throw validationError("Freight charges cannot be negative");
  }

  const interim = params.lines.map((line, index) => {
    const unitQty = roundQty(line.unitQty);
    const conversionFactor = roundConversionFactor(line.conversionFactor);
    const baseQty = convertToBaseQty(unitQty, conversionFactor);
    const unitPrice = roundMoney(line.unitPrice);
    const discountAmount = roundMoney(line.discountAmount);
    const gstRate = roundPct(line.gstRate);

    const grossLine = roundMoney(unitQty.times(unitPrice));
    if (discountAmount.isNegative() || discountAmount.greaterThan(grossLine)) {
      throw validationError(
        `Line ${index + 1} discount (${formatFixedMoney(discountAmount)}) cannot exceed line gross (${formatFixedMoney(grossLine)})`,
      );
    }

    const taxableAmount = roundMoney(grossLine.minus(discountAmount));
    const taxAmount = roundMoney(taxableAmount.times(gstRate).dividedBy(100));
    const lineTotal = roundMoney(taxableAmount.plus(taxAmount));

    return {
      unitQty,
      conversionFactor,
      baseQty,
      unitPrice,
      discountAmount,
      gstRate,
      taxableAmount,
      taxAmount,
      lineTotal,
    };
  });

  const totalTaxable = sumMoney(interim.map((l) => l.taxableAmount));
  const weights = totalTaxable.greaterThan(0)
    ? interim.map((l) => l.taxableAmount)
    : interim.map((l) => l.baseQty);

  const freightShares = allocateProportional(freight, weights);
  const claimItc = params.gstRegistrationType === "REGULAR";

  const computedLines: ComputedPurchaseLine[] = interim.map((line, idx) => {
    const allocatedFreight = freightShares[idx] ?? roundMoney(0);
    const inventoryAssetCost = claimItc
      ? roundMoney(line.taxableAmount.plus(allocatedFreight))
      : roundMoney(line.lineTotal.plus(allocatedFreight));
    const claimableInputTax = claimItc ? line.taxAmount : roundMoney(0);
    const effectiveBaseUnitCost = roundCost(inventoryAssetCost.dividedBy(line.baseQty));

    return {
      ...line,
      allocatedFreight,
      inventoryAssetCost,
      claimableInputTax,
      effectiveBaseUnitCost,
    };
  });

  const totalDiscount = sumMoney(computedLines.map((l) => l.discountAmount));
  const totalTax = sumMoney(computedLines.map((l) => l.taxAmount));
  const grandTotal = roundMoney(totalTaxable.plus(totalTax).plus(freight));
  const totalInventoryAssetDebit = sumMoney(computedLines.map((l) => l.inventoryAssetCost));
  const totalInputGstDebit = sumMoney(computedLines.map((l) => l.claimableInputTax));

  return {
    lines: computedLines,
    subtotalTaxable: totalTaxable,
    totalDiscount,
    totalTax,
    freightCharges: freight,
    grandTotal,
    totalInventoryAssetDebit,
    totalInputGstDebit,
  };
}

function addDaysUtcDate(baseDate: Date, days: number): Date {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(baseDate);
  const dt = new Date(`${iso}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt;
}

export async function createPurchaseReceipt(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreatePurchaseInput;
}) {
  const { storeId, actorUserId, idempotencyKey, input } = params;

  return prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/purchases",
      payload: input,
      statusCode: 201,
      execute: async () => {
        const store = await tx.store.findUnique({
          where: { id: storeId },
          select: { gstRegistrationType: true },
        });
        if (!store) {
          throw notFoundError("Store not found");
        }

        const supplier = await lockSupplierRow(tx, storeId, input.supplierId);
        if (!supplier.isActive) {
          throw validationError("Selected supplier is inactive");
        }

        const invoiceDate = input.invoiceDate ? new Date(input.invoiceDate) : new Date();
        if (Number.isNaN(invoiceDate.getTime())) {
          throw validationError("Invalid invoiceDate");
        }

        let dueDate: Date | null = parseExpiryDateOrNull(input.dueDate);
        if (!dueDate && supplier.defaultPaymentTermsDays > 0) {
          dueDate = addDaysUtcDate(invoiceDate, supplier.defaultPaymentTermsDays);
        }

        if (input.purchaseOrderId) {
          const po = await tx.purchaseOrder.findFirst({
            where: { id: input.purchaseOrderId, storeId, supplierId: supplier.id },
            select: { id: true, status: true, poNumber: true },
          });
          if (!po) {
            throw notFoundError("Linked purchase order was not found for this supplier");
          }
          if (po.status !== "ORDERED" && po.status !== "PARTIALLY_RECEIVED") {
            throw conflictError(
              "CONFLICT",
              `Purchase order ${po.poNumber} has status ${po.status} and cannot be received`,
            );
          }
        }

        const productIds = Array.from(new Set(input.items.map((i) => i.productId))).sort((a, b) =>
          a.localeCompare(b),
        );
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, storeId },
          include: {
            productUnits: { select: { unitId: true, factorToBase: true } },
          },
        });
        const productMap = new Map(products.map((p) => [p.id, p]));

        // Validate every product, unit conversion, batch/expiry requirement before mutations
        const resolvedInputs = input.items.map((item) => {
          const prod = productMap.get(item.productId);
          if (!prod) {
            throw notFoundError("One or more products were not found in this store");
          }
          const unitLink = prod.productUnits.find((pu) => pu.unitId === item.unitId);
          if (!unitLink) {
            throw validationError(`Selected unit is not configured for "${prod.name}"`);
          }

          const expiryDate = parseExpiryDateOrNull(item.expiryDate);
          if (prod.trackBatches && !item.batchNumber?.trim()) {
            throw validationError(`Batch number is required for "${prod.name}"`);
          }
          if (prod.trackExpiry && !expiryDate) {
            throw validationError(`Expiry date is required for "${prod.name}"`);
          }

          return {
            raw: item,
            product: prod,
            factorToBase: roundConversionFactor(unitLink.factorToBase),
            gstRate: item.gstRate ?? prod.gstRate.toFixed(2),
            expiryDate,
          };
        });

        const calc = computePurchaseReceiptLines({
          gstRegistrationType: store.gstRegistrationType,
          freightCharges: input.freightCharges,
          lines: resolvedInputs.map((r) => ({
            unitQty: r.raw.unitQty,
            conversionFactor: r.factorToBase,
            unitPrice: r.raw.unitPrice,
            discountAmount: r.raw.discountAmount,
            gstRate: r.gstRate,
          })),
        });

        if (
          input.initialPayment &&
          roundMoney(input.initialPayment.amount).greaterThan(calc.grandTotal)
        ) {
          throw validationError(
            `Initial payment ₹${formatFixedMoney(input.initialPayment.amount)} cannot exceed purchase grand total ₹${formatFixedMoney(calc.grandTotal)}`,
          );
        }

        // Pre-lock InventoryBalance rows in ascending productId order
        for (const pid of productIds) {
          await lockAndEnsureInventoryBalance(tx, storeId, pid);
        }

        const purchaseNumber = await nextDocumentNumber(tx, storeId, "PURCHASE", invoiceDate);

        const createdPurchase = await tx.purchase.create({
          data: {
            storeId,
            purchaseNumber,
            supplierId: supplier.id,
            purchaseOrderId: input.purchaseOrderId ?? null,
            supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
            invoiceDate,
            dueDate,
            subtotalAmount: calc.subtotalTaxable,
            discountAmount: calc.totalDiscount,
            taxAmount: calc.totalTax,
            freightCharges: calc.freightCharges,
            grandTotal: calc.grandTotal,
            paidAmount: 0,
            balanceDue: calc.grandTotal,
            status: "COMPLETED",
            notes: input.notes?.trim() || null,
            createdByUserId: actorUserId,
          },
        });

        const createdItems = [];
        for (let i = 0; i < resolvedInputs.length; i += 1) {
          const itemInput = resolvedInputs[i]!;
          const lineCalc = calc.lines[i]!;

          const pItem = await tx.purchaseItem.create({
            data: {
              purchaseId: createdPurchase.id,
              productId: itemInput.product.id,
              unitId: itemInput.raw.unitId,
              unitQty: lineCalc.unitQty,
              conversionFactor: lineCalc.conversionFactor,
              baseQty: lineCalc.baseQty,
              returnedBaseQty: 0,
              unitPrice: lineCalc.unitPrice,
              discountAmount: lineCalc.discountAmount,
              gstRate: lineCalc.gstRate,
              taxableAmount: lineCalc.taxableAmount,
              taxAmount: lineCalc.taxAmount,
              lineTotal: lineCalc.lineTotal,
              effectiveBaseUnitCost: lineCalc.effectiveBaseUnitCost,
              batchNumber: itemInput.raw.batchNumber?.trim() || null,
              expiryDate: itemInput.expiryDate,
            },
          });

          createdItems.push(pItem);

          await increaseStock(tx, {
            storeId,
            productId: itemInput.product.id,
            movementType: "PURCHASE_IN",
            qtyBase: lineCalc.baseQty,
            unitCostBase: lineCalc.effectiveBaseUnitCost,
            totalCostOverride: lineCalc.inventoryAssetCost,
            displayUnitId: itemInput.raw.unitId,
            displayQty: lineCalc.unitQty,
            conversionFactor: lineCalc.conversionFactor,
            referenceType: "PURCHASE",
            referenceId: createdPurchase.id,
            reason: `Purchase ${purchaseNumber}${input.supplierInvoiceNo ? ` (Inv ${input.supplierInvoiceNo})` : ""}`,
            actorUserId,
            batchNumber: itemInput.raw.batchNumber?.trim() || null,
            expiryDate: itemInput.expiryDate,
            purchaseItemId: pItem.id,
          });
        }

        // Update linked Purchase Order received quantities & status if specified
        if (input.purchaseOrderId) {
          const poItems = await tx.purchaseOrderItem.findMany({
            where: { purchaseOrderId: input.purchaseOrderId },
          });

          for (const poItem of poItems) {
            const matchingReceiptQty = resolvedInputs
              .filter(
                (r) => r.product.id === poItem.productId && r.raw.unitId === poItem.unitId,
              )
              .reduce((acc, r) => roundQty(acc.plus(r.raw.unitQty)), new KiranaDecimal(0));

            if (matchingReceiptQty.greaterThan(0)) {
              const newReceived = roundQty(
                toDecimal(poItem.receivedQty).plus(matchingReceiptQty),
              );
              await tx.purchaseOrderItem.update({
                where: { id: poItem.id },
                data: { receivedQty: newReceived },
              });
              poItem.receivedQty = newReceived as unknown as typeof poItem.receivedQty;
            }
          }

          const allReceived = poItems.every((it) =>
            roundQty(it.receivedQty).greaterThanOrEqualTo(roundQty(it.orderedQty)),
          );
          await tx.purchaseOrder.update({
            where: { id: input.purchaseOrderId },
            data: { status: allReceived ? "RECEIVED" : "PARTIALLY_RECEIVED" },
          });
        }

        // Credit supplier payable balance and post Purchase GL entry
        let finalSupplierBalance = supplier.currentPayableBalance;
        let purchaseJournalNumber: string | null = null;

        if (calc.grandTotal.greaterThan(0)) {
          const ledger = await appendSupplierLedgerAndUpdateBalance(tx, {
            storeId,
            supplierId: supplier.id,
            entryType: "PURCHASE_CREDIT",
            referenceType: "PURCHASE",
            referenceId: createdPurchase.id,
            creditAmount: calc.grandTotal,
            entryDate: invoiceDate,
            notes: `Purchase bill ${purchaseNumber}`,
            actorUserId,
          });
          finalSupplierBalance = ledger.balanceAfter;

          const journalLines: Array<{
            accountCode: string;
            debitAmount?: DecimalInput;
            creditAmount?: DecimalInput;
            memo?: string;
          }> = [];

          if (calc.totalInventoryAssetDebit.greaterThan(0)) {
            journalLines.push({
              accountCode: "1300",
              debitAmount: calc.totalInventoryAssetDebit,
              memo: `${purchaseNumber} inventory asset`,
            });
          }
          if (calc.totalInputGstDebit.greaterThan(0)) {
            journalLines.push({
              accountCode: "1400",
              debitAmount: calc.totalInputGstDebit,
              memo: `${purchaseNumber} GST input tax credit`,
            });
          }
          journalLines.push({
            accountCode: "2000",
            creditAmount: calc.grandTotal,
            memo: `${purchaseNumber} payable to ${supplier.name}`,
          });

          const jrn = await postJournalEntry(tx, {
            storeId,
            actorUserId,
            sourceType: "PURCHASE",
            sourceId: createdPurchase.id,
            entryDate: invoiceDate,
            description: `Purchase receipt ${purchaseNumber} from ${supplier.name}`,
            lines: journalLines,
          });
          purchaseJournalNumber = jrn.entryNumber;
        }

        // Optional immediate payment against this purchase bill
        let immediatePaymentResult = null;
        if (input.initialPayment) {
          immediatePaymentResult = await postSupplierPaymentInsideTx(tx, {
            storeId,
            supplierId: supplier.id,
            purchaseId: createdPurchase.id,
            amount: input.initialPayment.amount,
            paymentMethod: input.initialPayment.paymentMethod,
            referenceNumber: input.initialPayment.referenceNumber,
            paymentDate: invoiceDate,
            notes: input.initialPayment.notes ?? `Immediate payment for ${purchaseNumber}`,
            actorUserId,
          });
          finalSupplierBalance = roundMoney(immediatePaymentResult.balanceAfter);
        }

        const refreshedPurchase = await tx.purchase.findUniqueOrThrow({
          where: { id: createdPurchase.id },
          select: { paidAmount: true, balanceDue: true },
        });

        return {
          id: createdPurchase.id,
          purchaseNumber: createdPurchase.purchaseNumber,
          supplierId: supplier.id,
          supplierName: supplier.name,
          purchaseOrderId: createdPurchase.purchaseOrderId,
          supplierInvoiceNo: createdPurchase.supplierInvoiceNo,
          invoiceDate: createdPurchase.invoiceDate.toISOString(),
          dueDate: createdPurchase.dueDate
            ? createdPurchase.dueDate.toISOString().slice(0, 10)
            : null,
          subtotalAmount: formatFixedMoney(calc.subtotalTaxable),
          discountAmount: formatFixedMoney(calc.totalDiscount),
          taxAmount: formatFixedMoney(calc.totalTax),
          freightCharges: formatFixedMoney(calc.freightCharges),
          grandTotal: formatFixedMoney(calc.grandTotal),
          paidAmount: formatFixedMoney(refreshedPurchase.paidAmount),
          balanceDue: formatFixedMoney(refreshedPurchase.balanceDue),
          supplierBalanceAfter: formatFixedMoney(finalSupplierBalance),
          status: createdPurchase.status,
          journalEntryNumber: purchaseJournalNumber,
          initialPayment: immediatePaymentResult,
          items: createdItems.map((it) => ({
            id: it.id,
            productId: it.productId,
            unitId: it.unitId,
            unitQty: formatFixedQty(it.unitQty),
            baseQty: formatFixedQty(it.baseQty),
            taxableAmount: formatFixedMoney(it.taxableAmount),
            taxAmount: formatFixedMoney(it.taxAmount),
            lineTotal: formatFixedMoney(it.lineTotal),
            effectiveBaseUnitCost: formatFixedCost(it.effectiveBaseUnitCost),
          })),
        };
      },
    });
  });
}

export async function listPurchases(storeId: string, query: ListPurchasesQuery) {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    dateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    dateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const where: Prisma.PurchaseWhereInput = {
    storeId,
    ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(dateFilter.gte || dateFilter.lte ? { invoiceDate: dateFilter } : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.purchase.count({ where }),
    prisma.purchase.findMany({
      where,
      include: {
        supplier: { select: { id: true, name: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((p) => ({
      id: p.id,
      purchaseNumber: p.purchaseNumber,
      supplierId: p.supplier.id,
      supplierName: p.supplier.name,
      supplierInvoiceNo: p.supplierInvoiceNo,
      invoiceDate: p.invoiceDate.toISOString(),
      dueDate: p.dueDate ? p.dueDate.toISOString().slice(0, 10) : null,
      grandTotal: formatFixedMoney(p.grandTotal),
      paidAmount: formatFixedMoney(p.paidAmount),
      balanceDue: formatFixedMoney(p.balanceDue),
      status: p.status,
      itemCount: p._count.items,
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getPurchaseById(storeId: string, purchaseId: string) {
  const purchase = await prisma.purchase.findFirst({
    where: { id: purchaseId, storeId },
    include: {
      supplier: { select: { id: true, name: true, phone: true, gstin: true } },
      purchaseOrder: { select: { id: true, poNumber: true } },
      createdBy: { select: { fullName: true } },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              baseUnit: { select: { id: true, symbol: true } },
            },
          },
          unit: { select: { id: true, symbol: true, name: true } },
          inventoryBatches: {
            select: { id: true, batchNumber: true, expiryDate: true, remainingQty: true },
          },
        },
      },
      purchaseReturns: {
        orderBy: [{ createdAt: "desc" }],
        include: {
          items: {
            include: {
              product: { select: { name: true } },
            },
          },
        },
      },
      payments: {
        orderBy: [{ paymentDate: "desc" }],
        select: {
          id: true,
          paymentNumber: true,
          amount: true,
          paymentMethod: true,
          referenceNumber: true,
          paymentDate: true,
        },
      },
    },
  });

  if (!purchase) {
    throw notFoundError("Purchase not found");
  }

  return {
    id: purchase.id,
    purchaseNumber: purchase.purchaseNumber,
    supplier: purchase.supplier,
    purchaseOrder: purchase.purchaseOrder,
    supplierInvoiceNo: purchase.supplierInvoiceNo,
    invoiceDate: purchase.invoiceDate.toISOString(),
    dueDate: purchase.dueDate ? purchase.dueDate.toISOString().slice(0, 10) : null,
    subtotalAmount: formatFixedMoney(purchase.subtotalAmount),
    discountAmount: formatFixedMoney(purchase.discountAmount),
    taxAmount: formatFixedMoney(purchase.taxAmount),
    freightCharges: formatFixedMoney(purchase.freightCharges),
    grandTotal: formatFixedMoney(purchase.grandTotal),
    paidAmount: formatFixedMoney(purchase.paidAmount),
    balanceDue: formatFixedMoney(purchase.balanceDue),
    status: purchase.status,
    notes: purchase.notes,
    createdByName: purchase.createdBy.fullName,
    items: purchase.items.map((it) => {
      const remainingReturnableBase = roundQty(
        toDecimal(it.baseQty).minus(toDecimal(it.returnedBaseQty)),
      );
      return {
        id: it.id,
        productId: it.productId,
        productName: it.product.name,
        sku: it.product.sku,
        baseUnit: it.product.baseUnit,
        unitId: it.unitId,
        unitSymbol: it.unit.symbol,
        unitQty: formatFixedQty(it.unitQty),
        conversionFactor: toDecimal(it.conversionFactor).toFixed(6),
        baseQty: formatFixedQty(it.baseQty),
        returnedBaseQty: formatFixedQty(it.returnedBaseQty),
        remainingReturnableBaseQty: formatFixedQty(remainingReturnableBase),
        unitPrice: formatFixedMoney(it.unitPrice),
        discountAmount: formatFixedMoney(it.discountAmount),
        gstRate: toDecimal(it.gstRate).toFixed(2),
        taxableAmount: formatFixedMoney(it.taxableAmount),
        taxAmount: formatFixedMoney(it.taxAmount),
        lineTotal: formatFixedMoney(it.lineTotal),
        effectiveBaseUnitCost: formatFixedCost(it.effectiveBaseUnitCost),
        batchNumber: it.batchNumber,
        expiryDate: it.expiryDate ? it.expiryDate.toISOString().slice(0, 10) : null,
        batches: it.inventoryBatches.map((b) => ({
          id: b.id,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate ? b.expiryDate.toISOString().slice(0, 10) : null,
          remainingQty: formatFixedQty(b.remainingQty),
        })),
      };
    }),
    returns: purchase.purchaseReturns.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      returnDate: r.returnDate.toISOString(),
      totalAmount: formatFixedMoney(r.totalAmount),
      settlementMode: r.settlementMode,
      reason: r.reason,
      itemCount: r.items.length,
    })),
    payments: purchase.payments.map((p) => ({
      id: p.id,
      paymentNumber: p.paymentNumber,
      amount: formatFixedMoney(p.amount),
      paymentMethod: p.paymentMethod,
      referenceNumber: p.referenceNumber,
      paymentDate: p.paymentDate.toISOString(),
    })),
  };
}

/**
 * Verifies Phase 4 supplier payable invariants:
 * SUM(Supplier.currentPayableBalance) == Balance(Account 2000) == SUM(ledger credit - debit).
 */
export async function verifySupplierPayableIntegrity(storeId: string) {
  const [suppliers, ledgerAggs, gl2000] = await Promise.all([
    prisma.supplier.findMany({
      where: { storeId },
      select: { id: true, name: true, currentPayableBalance: true },
    }),
    prisma.supplierLedgerEntry.groupBy({
      by: ["supplierId"],
      where: { storeId },
      _sum: { creditAmount: true, debitAmount: true },
    }),
    getAccountBalance(prisma, storeId, "2000"),
  ]);

  const ledgerBySupplier = new Map(
    ledgerAggs.map((l) => [
      l.supplierId,
      roundMoney(toDecimal(l._sum.creditAmount ?? 0).minus(toDecimal(l._sum.debitAmount ?? 0))),
    ]),
  );

  let sumSupplierPayables = roundMoney(0);
  const mismatches: string[] = [];

  for (const s of suppliers) {
    const bal = roundMoney(s.currentPayableBalance);
    const ledgerNet = ledgerBySupplier.get(s.id) ?? roundMoney(0);
    sumSupplierPayables = roundMoney(sumSupplierPayables.plus(bal));
    if (!bal.equals(ledgerNet)) {
      mismatches.push(
        `supplier=${s.id} cached=${formatFixedMoney(bal)} ledger=${formatFixedMoney(ledgerNet)}`,
      );
    }
  }

  return {
    ok: mismatches.length === 0 && sumSupplierPayables.equals(gl2000.netBalance),
    sumSupplierPayables: formatFixedMoney(sumSupplierPayables),
    glAccount2000Balance: formatFixedMoney(gl2000.netBalance),
    mismatches,
  };
}
