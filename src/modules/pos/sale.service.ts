import type { PaymentChannel, Prisma, SalePaymentMethod } from "@prisma/client";
import type Decimal from "decimal.js";
import { prisma, type DbTransactionClient } from "@/shared/db/prisma";
import {
  formatFixedCost,
  formatFixedMoney,
  formatFixedQty,
  KiranaDecimal,
  roundCost,
  roundMoney,
  roundPct,
  roundQty,
  toDecimal,
  type DecimalInput,
} from "@/shared/decimal/money";
import {
  businessRuleError,
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from "@/shared/errors/domain-error";
import { withIdempotency } from "@/shared/idempotency/idempotency";
import { postJournalEntry } from "@/modules/accounting/accounting.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { hasPermission } from "@/modules/auth/permissions";
import { mapChannelToGlAccountCode, recordCashbookEntry } from "@/modules/cashbook/cashbook.service";
import { deriveEquivalentUnitPrice, roundConversionFactor } from "@/modules/catalog/units";
import {
  appendCustomerLedgerAndUpdateBalance,
  lockCustomerRow,
} from "@/modules/customers/customer.service";
import {
  deductStock,
  lockAndEnsureInventoryBalance,
} from "@/modules/inventory/inventory.service";
import { computePosSaleTotals, validateSaleTenderSplit } from "@/modules/pos/pricing";
import type {
  CompleteHeldSaleInput,
  CreateSaleInput,
  ListSalesQuery,
} from "@/modules/pos/sale.schema";
import { nextDocumentNumber } from "@/modules/store/sequence";
import { triggerAutoWhatsAppForSale } from "@/modules/whatsapp/whatsapp.service";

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

function groupPaymentsByChannel(
  payments: ReadonlyArray<{ paymentMethod: SalePaymentMethod; amount: Decimal }>,
): Array<{ channel: PaymentChannel; amount: Decimal }> {
  const map = new Map<PaymentChannel, Decimal>();
  for (const p of payments) {
    const channel: PaymentChannel = p.paymentMethod;
    const prev = map.get(channel) ?? roundMoney(0);
    map.set(channel, roundMoney(prev.plus(p.amount)));
  }
  return Array.from(map.entries()).map(([channel, amount]) => ({ channel, amount }));
}

async function resolveAndPriceSaleLines(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    actorUserId: string;
    billDiscountAmount: DecimalInput;
    applyRoundOff: boolean;
    items: ReadonlyArray<{
      productId: string;
      unitId: string;
      unitQty: DecimalInput;
      unitPrice?: DecimalInput;
      lineDiscountAmount: DecimalInput;
    }>;
  },
) {
  const [store, actor, products] = await Promise.all([
    tx.store.findUniqueOrThrow({
      where: { id: params.storeId },
      select: { gstRegistrationType: true },
    }),
    tx.user.findUniqueOrThrow({
      where: { id: params.actorUserId },
      select: { role: true, maxDiscountPct: true },
    }),
    tx.product.findMany({
      where: {
        id: { in: Array.from(new Set(params.items.map((i) => i.productId))) },
        storeId: params.storeId,
      },
      include: {
        productUnits: {
          include: {
            unit: { select: { id: true, symbol: true } },
          },
        },
      },
    }),
  ]);

  const productMap = new Map(products.map((p) => [p.id, p]));

  const resolvedInputs = params.items.map((item) => {
    const product = productMap.get(item.productId);
    if (!product || !product.isActive) {
      throw notFoundError("One or more products were not found or inactive");
    }

    const unitLink = product.productUnits.find((pu) => pu.unitId === item.unitId);
    if (!unitLink) {
      throw validationError(`Selected unit is not configured for "${product.name}"`);
    }

    const defaultSaleLink = product.productUnits.find(
      (pu) => pu.unitId === product.defaultSaleUnitId,
    );
    const defaultSaleFactor = defaultSaleLink
      ? roundConversionFactor(defaultSaleLink.factorToBase)
      : toDecimal(1);
    const factorToBase = roundConversionFactor(unitLink.factorToBase);

    const resolvedUnitPrice =
      item.unitPrice !== undefined
        ? roundMoney(item.unitPrice)
        : unitLink.unitSellingPrice !== null
          ? roundMoney(unitLink.unitSellingPrice)
          : deriveEquivalentUnitPrice(product.sellingPrice, defaultSaleFactor, factorToBase);

    const resolvedMrp =
      unitLink.unitMrp !== null
        ? roundMoney(unitLink.unitMrp)
        : deriveEquivalentUnitPrice(product.mrp, defaultSaleFactor, factorToBase);

    return {
      raw: item,
      product,
      unitLink,
      resolvedUnitPrice,
      resolvedMrp,
      factorToBase,
    };
  });

  const totals = computePosSaleTotals({
    gstRegistrationType: store.gstRegistrationType,
    billDiscountAmount: params.billDiscountAmount,
    applyRoundOff: params.applyRoundOff,
    lines: resolvedInputs.map((r) => ({
      unitQty: r.raw.unitQty,
      conversionFactor: r.factorToBase,
      unitPrice: r.resolvedUnitPrice,
      lineDiscountAmount: r.raw.lineDiscountAmount,
      taxMode: r.product.taxMode,
      gstRate: r.product.gstRate,
    })),
  });

  if (
    totals.discountAmount.greaterThan(0) &&
    totals.effectiveDiscountPct.greaterThan(roundPct(actor.maxDiscountPct)) &&
    !hasPermission(actor.role, "pos:discount_override")
  ) {
    throw forbiddenError(
      `Bill discount (${totals.effectiveDiscountPct.toFixed(2)}%) exceeds your role limit (${roundPct(actor.maxDiscountPct).toFixed(2)}%)`,
    );
  }

  return { store, actor, resolvedInputs, totals };
}

export async function finalizeSaleInTx(
  tx: DbTransactionClient,
  params: {
    storeId: string;
    actorUserId: string;
    existingHeldSaleId?: string;
    customerId: string | null;
    overrideCreditLimit: boolean;
    billDiscountAmount: DecimalInput;
    applyRoundOff: boolean;
    exchangeForReturnId?: string | null;
    notes?: string | null;
    extraRevenueCharge?: { amount: DecimalInput; label: string };
    ignoreReservedQtyForStock?: boolean;
    saleSourceLabel?: string;
    items: ReadonlyArray<{
      productId: string;
      unitId: string;
      unitQty: DecimalInput;
      unitPrice?: DecimalInput;
      lineDiscountAmount: DecimalInput;
    }>;
    payments: ReadonlyArray<{
      paymentMethod: SalePaymentMethod;
      amount: DecimalInput;
      referenceNumber?: string | null;
    }>;
    creditAmount: DecimalInput;
    ipAddress?: string | null;
  },
) {
  const { actor, resolvedInputs, totals } = await resolveAndPriceSaleLines(tx, {
    storeId: params.storeId,
    actorUserId: params.actorUserId,
    billDiscountAmount: params.billDiscountAmount,
    applyRoundOff: params.applyRoundOff,
    items: params.items,
  });

  const extraCharge = roundMoney(params.extraRevenueCharge?.amount ?? 0);
  if (extraCharge.isNegative()) {
    throw validationError("Additional revenue charge cannot be negative");
  }
  const effectiveSubtotalGross = roundMoney(totals.subtotalGross.plus(extraCharge));
  const effectiveTaxableAmount = roundMoney(totals.taxableAmount.plus(extraCharge));
  const effectiveGrandTotal = roundMoney(totals.grandTotal.plus(extraCharge));

  const tender = validateSaleTenderSplit({
    grandTotal: effectiveGrandTotal,
    payments: params.payments,
    creditAmount: params.creditAmount,
  });

  if (params.exchangeForReturnId) {
    const retExists = await tx.salesReturn.findFirst({
      where: { id: params.exchangeForReturnId, storeId: params.storeId },
      select: { id: true },
    });
    if (!retExists) {
      throw notFoundError("Linked sales return for exchange was not found");
    }
  }

  const saleDate = new Date();
  let dueDate: Date | null = null;
  let customerRecord: Awaited<ReturnType<typeof lockCustomerRow>> | null = null;

  if (params.customerId) {
    customerRecord = await lockCustomerRow(tx, params.storeId, params.customerId);
    if (!customerRecord.isActive) {
      throw validationError("Selected customer is inactive");
    }
  }

  if (tender.creditAmount.greaterThan(0)) {
    if (!customerRecord) {
      throw validationError("Select a registered customer for Udhaar (credit) sales");
    }

    const projectedBalance = roundMoney(
      customerRecord.currentBalance.plus(tender.creditAmount),
    );
    if (
      customerRecord.creditLimit !== null &&
      projectedBalance.greaterThan(customerRecord.creditLimit)
    ) {
      if (!params.overrideCreditLimit) {
        throw businessRuleError(
          "CREDIT_LIMIT_EXCEEDED",
          `Customer "${customerRecord.name}" credit limit ₹${formatFixedMoney(customerRecord.creditLimit)} exceeded (projected balance ₹${formatFixedMoney(projectedBalance)})`,
        );
      }
      if (!hasPermission(actor.role, "customer:credit_override")) {
        throw forbiddenError("You do not have permission to override customer credit limit");
      }
    }

    if (customerRecord.paymentTermsDays > 0) {
      dueDate = addDaysUtcDate(saleDate, customerRecord.paymentTermsDays);
    }
  }

  // Deterministic lock ordering across all unique products before stock deduction
  const uniqueProductIds = Array.from(
    new Set(resolvedInputs.map((r) => r.product.id)),
  ).sort((a, b) => a.localeCompare(b));
  for (const pid of uniqueProductIds) {
    await lockAndEnsureInventoryBalance(tx, params.storeId, pid);
  }

  const invoiceNumber = await nextDocumentNumber(tx, params.storeId, "SALE_INV", saleDate);

  // If completing a HELD sale, replace its draft items cleanly
  let saleId: string;
  if (params.existingHeldSaleId) {
    await tx.saleItem.deleteMany({ where: { saleId: params.existingHeldSaleId } });
    await tx.sale.update({
      where: { id: params.existingHeldSaleId },
      data: {
        invoiceNumber,
        customerId: params.customerId,
        status: "COMPLETED",
        saleDate,
        subtotalGross: effectiveSubtotalGross,
        discountAmount: totals.discountAmount,
        taxableAmount: effectiveTaxableAmount,
        taxAmount: totals.taxAmount,
        roundOffAmount: totals.roundOffAmount,
        grandTotal: effectiveGrandTotal,
        paidAmount: tender.paidAmount,
        creditAmount: tender.creditAmount,
        totalCogs: 0,
        dueDate,
        exchangeForReturnId: params.exchangeForReturnId ?? null,
        cashierUserId: params.actorUserId,
        notes: params.notes?.trim() || null,
      },
    });
    saleId = params.existingHeldSaleId;
  } else {
    const createdSale = await tx.sale.create({
      data: {
        storeId: params.storeId,
        invoiceNumber,
        customerId: params.customerId,
        status: "COMPLETED",
        saleDate,
        subtotalGross: effectiveSubtotalGross,
        discountAmount: totals.discountAmount,
        taxableAmount: effectiveTaxableAmount,
        taxAmount: totals.taxAmount,
        roundOffAmount: totals.roundOffAmount,
        grandTotal: effectiveGrandTotal,
        paidAmount: tender.paidAmount,
        creditAmount: tender.creditAmount,
        totalCogs: 0,
        dueDate,
        exchangeForReturnId: params.exchangeForReturnId ?? null,
        cashierUserId: params.actorUserId,
        notes: params.notes?.trim() || null,
      },
    });
    saleId = createdSale.id;
  }

  let totalCogs = new KiranaDecimal(0);
  const createdItems = [];

  for (let i = 0; i < resolvedInputs.length; i += 1) {
    const itemRef = resolvedInputs[i]!;
    const lineCalc = totals.lines[i]!;

    const sourceLabel = params.saleSourceLabel ?? "POS Sale";
    const stockRes = await deductStock(tx, {
      storeId: params.storeId,
      productId: itemRef.product.id,
      movementType: "SALE_OUT",
      qtyBase: lineCalc.baseQty,
      displayUnitId: itemRef.raw.unitId,
      displayQty: lineCalc.unitQty,
      conversionFactor: lineCalc.conversionFactor,
      referenceType: "SALE",
      referenceId: saleId,
      reason: `${sourceLabel} ${invoiceNumber}`,
      actorUserId: params.actorUserId,
      ignoreReservedQty: params.ignoreReservedQtyForStock,
    });

    const cogsForLine = stockRes.totalCostDelta.abs();
    const wacPerBase = lineCalc.baseQty.greaterThan(0)
      ? roundCost(cogsForLine.dividedBy(lineCalc.baseQty))
      : roundCost(0);

    totalCogs = roundMoney(totalCogs.plus(cogsForLine));

    const saleItem = await tx.saleItem.create({
      data: {
        saleId,
        productId: itemRef.product.id,
        unitId: itemRef.raw.unitId,
        productNameSnapshot: itemRef.product.name,
        unitSymbolSnapshot: itemRef.unitLink.unit.symbol,
        unitQty: lineCalc.unitQty,
        conversionFactor: lineCalc.conversionFactor,
        baseQty: lineCalc.baseQty,
        returnedBaseQty: 0,
        unitPrice: lineCalc.unitPrice,
        mrpSnapshot: itemRef.resolvedMrp,
        discountAmount: lineCalc.totalDiscountAmount,
        taxModeSnapshot: lineCalc.taxMode,
        gstRate: lineCalc.gstRate,
        taxableAmount: lineCalc.taxableAmount,
        taxAmount: lineCalc.taxAmount,
        lineTotal: lineCalc.lineTotal,
        wacCostPerBaseUnit: wacPerBase,
        cogsTotal: cogsForLine,
      },
    });
    createdItems.push(saleItem);
  }

  await tx.sale.update({
    where: { id: saleId },
    data: { totalCogs },
  });

  if (tender.normalizedPayments.length > 0) {
    await tx.salePayment.createMany({
      data: tender.normalizedPayments.map((p) => ({
        saleId,
        paymentMethod: p.paymentMethod,
        amount: p.amount,
        referenceNumber: p.referenceNumber,
        receivedAt: saleDate,
      })),
    });
  }

  const channelTotals = groupPaymentsByChannel(tender.normalizedPayments);
  for (const ch of channelTotals) {
    await recordCashbookEntry(tx, {
      storeId: params.storeId,
      paymentChannel: ch.channel,
      direction: "IN",
      entryType: "SALE_RECEIPT",
      amount: ch.amount,
      referenceType: "SALE",
      referenceId: saleId,
      entryDate: saleDate,
      actorUserId: params.actorUserId,
      notes: `Invoice ${invoiceNumber}`,
    });
  }

  let customerBalanceAfter: string | null = null;
  if (tender.creditAmount.greaterThan(0) && customerRecord) {
    const ledger = await appendCustomerLedgerAndUpdateBalance(tx, {
      storeId: params.storeId,
      customerId: customerRecord.id,
      entryType: "CREDIT_SALE_DEBIT",
      referenceType: "SALE",
      referenceId: saleId,
      debitAmount: tender.creditAmount,
      entryDate: saleDate,
      notes: `Credit sale ${invoiceNumber}`,
      actorUserId: params.actorUserId,
    });
    customerBalanceAfter = formatFixedMoney(ledger.balanceAfter);

    if (
      params.overrideCreditLimit &&
      customerRecord.creditLimit !== null &&
      ledger.balanceAfter.greaterThan(customerRecord.creditLimit)
    ) {
      await recordAuditLog(tx, {
        storeId: params.storeId,
        actorUserId: params.actorUserId,
        action: "CREDIT_OVERRIDE",
        entityType: "Customer",
        entityId: customerRecord.id,
        beforeJson: {
          creditLimit: formatFixedMoney(customerRecord.creditLimit),
          balanceBefore: formatFixedMoney(customerRecord.currentBalance),
        },
        afterJson: {
          saleInvoice: invoiceNumber,
          balanceAfter: customerBalanceAfter,
        },
        reason: `Credit limit override on ${invoiceNumber}`,
        ipAddress: params.ipAddress ?? null,
      });
    }
  }

  // Single balanced GL Journal Entry for Sale Revenue, GST Output, Cash/Bank/AR, and COGS
  const glLines: Array<{
    accountCode: string;
    debitAmount?: DecimalInput;
    creditAmount?: DecimalInput;
    memo?: string;
  }> = [];

  for (const ch of channelTotals) {
    glLines.push({
      accountCode: mapChannelToGlAccountCode(ch.channel),
      debitAmount: ch.amount,
      memo: `${invoiceNumber} ${ch.channel} receipt`,
    });
  }
  if (tender.creditAmount.greaterThan(0)) {
    glLines.push({
      accountCode: "1200",
      debitAmount: tender.creditAmount,
      memo: `${invoiceNumber} customer Udhaar`,
    });
  }
  if (effectiveTaxableAmount.greaterThan(0)) {
    glLines.push({
      accountCode: "4000",
      creditAmount: effectiveTaxableAmount,
      memo: extraCharge.greaterThan(0)
        ? `${invoiceNumber} sales + ${params.extraRevenueCharge?.label ?? "delivery"} revenue`
        : `${invoiceNumber} sales revenue`,
    });
  }
  if (totals.taxAmount.greaterThan(0)) {
    glLines.push({
      accountCode: "2100",
      creditAmount: totals.taxAmount,
      memo: `${invoiceNumber} GST output payable`,
    });
  }
  if (totals.roundOffAmount.greaterThan(0)) {
    glLines.push({
      accountCode: "6400",
      creditAmount: totals.roundOffAmount,
      memo: `${invoiceNumber} rounding adjustment`,
    });
  } else if (totals.roundOffAmount.isNegative()) {
    glLines.push({
      accountCode: "6400",
      debitAmount: totals.roundOffAmount.abs(),
      memo: `${invoiceNumber} rounding adjustment`,
    });
  }

  if (totalCogs.greaterThan(0)) {
    glLines.push(
      {
        accountCode: "5000",
        debitAmount: totalCogs,
        memo: `${invoiceNumber} COGS`,
      },
      {
        accountCode: "1300",
        creditAmount: totalCogs,
        memo: `${invoiceNumber} inventory deduction`,
      },
    );
  }

  let journalEntryNumber: string | null = null;
  if (glLines.length >= 2) {
    const jrn = await postJournalEntry(tx, {
      storeId: params.storeId,
      actorUserId: params.actorUserId,
      sourceType: "SALE",
      sourceId: saleId,
      entryDate: saleDate,
      description: `${params.saleSourceLabel ?? "POS Sale"} ${invoiceNumber}`,
      lines: glLines,
    });
    journalEntryNumber = jrn.entryNumber;
  }

  return {
    id: saleId,
    invoiceNumber,
    status: "COMPLETED" as const,
    customerId: params.customerId,
    customerBalanceAfter,
    saleDate: saleDate.toISOString(),
    subtotalGross: formatFixedMoney(effectiveSubtotalGross),
    discountAmount: formatFixedMoney(totals.discountAmount),
    taxableAmount: formatFixedMoney(effectiveTaxableAmount),
    taxAmount: formatFixedMoney(totals.taxAmount),
    roundOffAmount: formatFixedMoney(totals.roundOffAmount),
    grandTotal: formatFixedMoney(effectiveGrandTotal),
    paidAmount: formatFixedMoney(tender.paidAmount),
    creditAmount: formatFixedMoney(tender.creditAmount),
    totalCogs: formatFixedMoney(totalCogs),
    journalEntryNumber,
    items: createdItems.map((it) => ({
      id: it.id,
      productId: it.productId,
      productName: it.productNameSnapshot,
      unitId: it.unitId,
      unitSymbol: it.unitSymbolSnapshot,
      unitQty: formatFixedQty(it.unitQty),
      baseQty: formatFixedQty(it.baseQty),
      unitPrice: formatFixedMoney(it.unitPrice),
      taxableAmount: formatFixedMoney(it.taxableAmount),
      taxAmount: formatFixedMoney(it.taxAmount),
      lineTotal: formatFixedMoney(it.lineTotal),
    })),
  };
}

export async function createSale(params: {
  storeId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CreateSaleInput;
  ipAddress?: string | null;
  baseUrl?: string;
}) {
  const { storeId, actorUserId, idempotencyKey, input, ipAddress, baseUrl } = params;

  const result = await prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: "POST:/api/v1/sales",
      payload: input,
      statusCode: 201,
      execute: async () => {
        if (input.action === "HOLD") {
          const { resolvedInputs, totals } = await resolveAndPriceSaleLines(tx, {
            storeId,
            actorUserId,
            billDiscountAmount: input.billDiscountAmount,
            applyRoundOff: input.applyRoundOff,
            items: input.items,
          });

          if (input.customerId) {
            const cust = await tx.customer.findFirst({
              where: { id: input.customerId, storeId, isActive: true },
              select: { id: true },
            });
            if (!cust) throw notFoundError("Customer not found");
          }

          const heldSale = await tx.sale.create({
            data: {
              storeId,
              invoiceNumber: null,
              customerId: input.customerId ?? null,
              status: "HELD",
              subtotalGross: totals.subtotalGross,
              discountAmount: totals.discountAmount,
              taxableAmount: totals.taxableAmount,
              taxAmount: totals.taxAmount,
              roundOffAmount: totals.roundOffAmount,
              grandTotal: totals.grandTotal,
              paidAmount: 0,
              creditAmount: 0,
              totalCogs: 0,
              cashierUserId: actorUserId,
              notes: input.notes?.trim() || null,
              items: {
                create: resolvedInputs.map((itemRef, idx) => {
                  const lc = totals.lines[idx]!;
                  return {
                    productId: itemRef.product.id,
                    unitId: itemRef.raw.unitId,
                    productNameSnapshot: itemRef.product.name,
                    unitSymbolSnapshot: itemRef.unitLink.unit.symbol,
                    unitQty: lc.unitQty,
                    conversionFactor: lc.conversionFactor,
                    baseQty: lc.baseQty,
                    returnedBaseQty: 0,
                    unitPrice: lc.unitPrice,
                    mrpSnapshot: itemRef.resolvedMrp,
                    discountAmount: lc.totalDiscountAmount,
                    taxModeSnapshot: lc.taxMode,
                    gstRate: lc.gstRate,
                    taxableAmount: lc.taxableAmount,
                    taxAmount: lc.taxAmount,
                    lineTotal: lc.lineTotal,
                    wacCostPerBaseUnit: 0,
                    cogsTotal: 0,
                  };
                }),
              },
            },
          });

          return {
            id: heldSale.id,
            invoiceNumber: null,
            status: "HELD" as const,
            customerId: heldSale.customerId,
            grandTotal: formatFixedMoney(heldSale.grandTotal),
            saleDate: heldSale.saleDate.toISOString(),
          };
        }

        return finalizeSaleInTx(tx, {
          storeId,
          actorUserId,
          customerId: input.customerId ?? null,
          overrideCreditLimit: input.overrideCreditLimit,
          billDiscountAmount: input.billDiscountAmount,
          applyRoundOff: input.applyRoundOff,
          exchangeForReturnId: input.exchangeForReturnId ?? null,
          notes: input.notes,
          items: input.items,
          payments: input.payments,
          creditAmount: input.creditAmount,
          ipAddress,
        });
      },
    });
  });

  if (result.data.status === "COMPLETED") {
    const whatsappAuto = await triggerAutoWhatsAppForSale({
      storeId,
      actorUserId,
      saleId: result.data.id,
      replayed: result.replayed,
      baseUrl,
    });
    if (whatsappAuto.triggered) {
      return {
        ...result,
        data: { ...result.data, whatsappAuto },
      };
    }
  }

  return result;
}

export async function completeHeldSale(params: {
  storeId: string;
  saleId: string;
  actorUserId: string;
  idempotencyKey: string;
  input: CompleteHeldSaleInput;
  ipAddress?: string | null;
  baseUrl?: string;
}) {
  const { storeId, saleId, actorUserId, idempotencyKey, input, ipAddress, baseUrl } = params;

  const result = await prisma.$transaction(async (tx) => {
    return withIdempotency(tx, {
      storeId,
      key: idempotencyKey,
      endpoint: `POST:/api/v1/sales/${saleId}/complete`,
      payload: input,
      statusCode: 200,
      execute: async () => {
        const heldRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
          SELECT "id", "status" FROM "Sale"
          WHERE "id" = ${saleId}::uuid AND "storeId" = ${storeId}::uuid
          FOR UPDATE
        `;
        const held = heldRows[0];
        if (!held) {
          throw notFoundError("Held sale was not found");
        }
        if (held.status !== "HELD") {
          throw conflictError(
            "CONFLICT",
            `Only HELD bills can be completed (current status: ${held.status})`,
          );
        }

        const existing = await tx.sale.findUniqueOrThrow({
          where: { id: saleId },
          include: { items: true },
        });

        const itemsToUse =
          input.items ??
          existing.items.map((it) => ({
            productId: it.productId,
            unitId: it.unitId,
            unitQty: formatFixedQty(it.unitQty),
            unitPrice: formatFixedMoney(it.unitPrice),
            lineDiscountAmount: formatFixedMoney(it.discountAmount),
          }));

        return finalizeSaleInTx(tx, {
          storeId,
          actorUserId,
          existingHeldSaleId: saleId,
          customerId:
            input.customerId !== undefined ? input.customerId : existing.customerId,
          overrideCreditLimit: input.overrideCreditLimit,
          billDiscountAmount: input.billDiscountAmount,
          applyRoundOff: input.applyRoundOff,
          notes: input.notes !== undefined ? input.notes : existing.notes,
          items: itemsToUse,
          payments: input.payments,
          creditAmount: input.creditAmount,
          ipAddress,
        });
      },
    });
  });

  const whatsappAuto = await triggerAutoWhatsAppForSale({
    storeId,
    actorUserId,
    saleId: result.data.id,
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

export async function discardHeldSale(storeId: string, saleId: string) {
  return prisma.$transaction(async (tx) => {
    const heldRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "Sale"
      WHERE "id" = ${saleId}::uuid AND "storeId" = ${storeId}::uuid
      FOR UPDATE
    `;
    const sale = heldRows[0];
    if (!sale) {
      throw notFoundError("Sale not found");
    }
    if (sale.status !== "HELD") {
      throw conflictError(
        "CONFLICT",
        "Completed or returned sales cannot be deleted; use Void or Sales Return",
      );
    }

    await tx.saleItem.deleteMany({ where: { saleId } });
    await tx.sale.delete({ where: { id: saleId } });
    return { deletedId: saleId };
  });
}

export async function listSales(storeId: string, query: ListSalesQuery) {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate)) {
    dateFilter.gte = new Date(`${query.fromDate}T00:00:00.000+05:30`);
  }
  if (query.toDate && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate)) {
    dateFilter.lte = new Date(`${query.toDate}T23:59:59.999+05:30`);
  }

  const search = query.search?.trim();

  const where: Prisma.SaleWhereInput = {
    storeId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.cashierUserId ? { cashierUserId: query.cashierUserId } : {}),
    ...(query.paymentMethod
      ? { payments: { some: { paymentMethod: query.paymentMethod } } }
      : {}),
    ...(dateFilter.gte || dateFilter.lte ? { saleDate: dateFilter } : {}),
    ...(search
      ? {
          OR: [
            { invoiceNumber: { contains: search, mode: "insensitive" } },
            { customer: { name: { contains: search, mode: "insensitive" } } },
            { customer: { phone: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        cashier: { select: { fullName: true } },
        payments: { select: { paymentMethod: true, amount: true } },
        _count: { select: { items: true } },
      },
      orderBy: [{ saleDate: "desc" }, { createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((s) => ({
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      status: s.status,
      saleDate: s.saleDate.toISOString(),
      customer: s.customer,
      cashierName: s.cashier.fullName,
      grandTotal: formatFixedMoney(s.grandTotal),
      paidAmount: formatFixedMoney(s.paidAmount),
      creditAmount: formatFixedMoney(s.creditAmount),
      itemCount: s._count.items,
      payments: s.payments.map((p) => ({
        paymentMethod: p.paymentMethod,
        amount: formatFixedMoney(p.amount),
      })),
    })),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getSaleById(storeId: string, saleId: string, canViewCost: boolean) {
  const sale = await prisma.sale.findFirst({
    where: { id: saleId, storeId },
    include: {
      store: {
        select: {
          name: true,
          address: true,
          phone: true,
          gstin: true,
          gstRegistrationType: true,
          receiptHeader: true,
          receiptFooter: true,
        },
      },
      customer: {
        select: { id: true, name: true, phone: true, address: true, gstin: true },
      },
      cashier: { select: { id: true, fullName: true } },
      voidedBy: { select: { fullName: true } },
      items: {
        include: {
          product: { select: { hsnCode: true, sku: true } },
        },
      },
      payments: { orderBy: [{ receivedAt: "asc" }] },
      salesReturns: {
        orderBy: [{ returnDate: "desc" }],
        select: {
          id: true,
          returnNumber: true,
          returnDate: true,
          totalRefundAmount: true,
          refundMode: true,
          reason: true,
        },
      },
    },
  });

  if (!sale) {
    throw notFoundError("Sale bill not found");
  }

  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    status: sale.status,
    saleDate: sale.saleDate.toISOString(),
    dueDate: sale.dueDate ? sale.dueDate.toISOString().slice(0, 10) : null,
    store: sale.store,
    customer: sale.customer,
    cashier: sale.cashier,
    voidReason: sale.voidReason,
    voidedByName: sale.voidedBy?.fullName ?? null,
    voidedAt: sale.voidedAt ? sale.voidedAt.toISOString() : null,
    subtotalGross: formatFixedMoney(sale.subtotalGross),
    discountAmount: formatFixedMoney(sale.discountAmount),
    taxableAmount: formatFixedMoney(sale.taxableAmount),
    taxAmount: formatFixedMoney(sale.taxAmount),
    roundOffAmount: formatFixedMoney(sale.roundOffAmount),
    grandTotal: formatFixedMoney(sale.grandTotal),
    paidAmount: formatFixedMoney(sale.paidAmount),
    creditAmount: formatFixedMoney(sale.creditAmount),
    ...(canViewCost ? { totalCogs: formatFixedMoney(sale.totalCogs) } : {}),
    notes: sale.notes,
    items: sale.items.map((it) => {
      const remainingReturnableBase = roundQty(
        toDecimal(it.baseQty).minus(toDecimal(it.returnedBaseQty)),
      );
      return {
        id: it.id,
        productId: it.productId,
        unitId: it.unitId,
        productName: it.productNameSnapshot,
        sku: it.product.sku,
        hsnCode: it.product.hsnCode,
        unitSymbol: it.unitSymbolSnapshot,
        unitQty: formatFixedQty(it.unitQty),
        conversionFactor: toDecimal(it.conversionFactor).toFixed(6),
        baseQty: formatFixedQty(it.baseQty),
        returnedBaseQty: formatFixedQty(it.returnedBaseQty),
        remainingReturnableBaseQty: formatFixedQty(remainingReturnableBase),
        unitPrice: formatFixedMoney(it.unitPrice),
        mrp: formatFixedMoney(it.mrpSnapshot),
        discountAmount: formatFixedMoney(it.discountAmount),
        taxMode: it.taxModeSnapshot,
        gstRate: toDecimal(it.gstRate).toFixed(2),
        taxableAmount: formatFixedMoney(it.taxableAmount),
        taxAmount: formatFixedMoney(it.taxAmount),
        lineTotal: formatFixedMoney(it.lineTotal),
        ...(canViewCost
          ? {
              wacCostPerBaseUnit: formatFixedCost(it.wacCostPerBaseUnit),
              cogsTotal: formatFixedMoney(it.cogsTotal),
            }
          : {}),
      };
    }),
    payments: sale.payments.map((p) => ({
      id: p.id,
      paymentMethod: p.paymentMethod,
      amount: formatFixedMoney(p.amount),
      referenceNumber: p.referenceNumber,
      receivedAt: p.receivedAt.toISOString(),
    })),
    returns: sale.salesReturns.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      returnDate: r.returnDate.toISOString(),
      totalRefundAmount: formatFixedMoney(r.totalRefundAmount),
      refundMode: r.refundMode,
      reason: r.reason,
    })),
  };
}
