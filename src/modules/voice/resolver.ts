import type { VoiceCommandStatus, VoiceIntentType } from "@prisma/client";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, formatFixedQty, toDecimal } from "@/shared/decimal/money";
import type { AuthContext } from "@/modules/auth/session";
import { hasPermission } from "@/modules/auth/permissions";
import { getDashboardData } from "@/modules/dashboard/dashboard.queries";
import { listInventoryBalances } from "@/modules/inventory/inventory.queries";
import { listCustomers } from "@/modules/customers/customer.queries";
import { computePosSaleTotals } from "@/modules/pos/pricing";
import {
  deriveEquivalentUnitPrice,
  inferUnitMeasurementDomain,
} from "@/modules/catalog/units";
import {
  parseVoiceCommand,
  type ParsedVoiceCommand,
  type ParsedVoiceItem,
} from "@/modules/voice/parser";

function convertLooseUnitQty(
  rawQty: number,
  spokenUnitHint: string | null,
  targetUnitCode: string,
): number {
  if (!spokenUnitHint) return rawQty;
  const from = spokenUnitHint.trim().toLowerCase();
  const to = targetUnitCode.trim().toLowerCase();
  if (from === to) return rawQty;

  const fromDomain = inferUnitMeasurementDomain(from);
  const toDomain = inferUnitMeasurementDomain(to);
  if (fromDomain !== toDomain) return rawQty;

  if (fromDomain === "MASS") {
    if ((from === "g" || from === "gm" || from === "gms") && to === "kg") {
      return Number((rawQty / 1000).toFixed(3));
    }
    if (from === "kg" && (to === "g" || to === "gm" || to === "gms")) {
      return Number((rawQty * 1000).toFixed(3));
    }
  }
  if (fromDomain === "VOLUME") {
    if (from === "ml" && (to === "l" || to === "ltr")) {
      return Number((rawQty / 1000).toFixed(3));
    }
    if ((from === "l" || from === "ltr") && to === "ml") {
      return Number((rawQty * 1000).toFixed(3));
    }
  }
  return rawQty;
}

export interface VoiceCandidateProduct {
  id: string;
  name: string;
  brand: string | null;
  sku: string;
  sellingPrice: string;
  purchasePrice: string;
  mrp: string;
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate: string;
  onHandQty: string;
  baseUnitSymbol: string;
  unitId: string;
  unitSymbol: string;
  conversionFactor: string;
  resolvedQty?: number;
  score: number;
}

export interface VoiceResolvedItem {
  rawPhrase: string;
  searchQuery: string;
  qty: number;
  unitHint: string | null;
  priceHint: number | null;
  resolved: VoiceCandidateProduct | null;
  candidates: VoiceCandidateProduct[];
  ambiguous: boolean;
}

export interface VoiceResolutionResponse {
  voiceLogId: string;
  transcript: string;
  locale: string;
  intent: VoiceIntentType;
  status: VoiceCommandStatus;
  requiresConfirmation: boolean;
  canUndo: boolean;
  spokenResponse: string;
  summaryTitle: string;
  clarificationPrompt: string | null;
  parsed: ParsedVoiceCommand;
  resolvedItems: VoiceResolvedItem[];
  resolvedCustomer: {
    id: string;
    name: string;
    phone: string | null;
    currentBalance: string;
  } | null;
  customerCandidates: Array<{ id: string; name: string; phone: string | null; currentBalance: string }>;
  resolvedSupplier: { id: string; name: string } | null;
  resolvedExpenseCategory: { id: string; name: string; code: string } | null;
  salePreview: {
    taxableAmount: string;
    taxAmount: string;
    grandTotal: string;
    paymentMode: string;
  } | null;
  readOnlyResult: unknown;
  catalogFallback?: VoiceCandidateProduct[];
}

function tokenizeWords(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function scoreProductCandidate(
  query: string,
  priceHint: number | null,
  prod: {
    name: string;
    brand: string | null;
    searchAliases: string | null;
    sku: string;
    barcode: string | null;
    sellingPrice: unknown;
    mrp: unknown;
  },
): number {
  const ql = query.toLowerCase().trim();
  const hay = `${prod.name} ${prod.brand ?? ""} ${prod.searchAliases ?? ""}`.toLowerCase();

  if (prod.barcode && prod.barcode.toLowerCase() === ql) return 1.0;
  if (prod.sku.toLowerCase() === ql) return 0.99;

  let textScore = 0;
  if (prod.name.toLowerCase().includes(ql)) {
    textScore = ql.length / Math.max(prod.name.length, ql.length) + 0.45;
  } else {
    const qTokens = tokenizeWords(ql);
    const hayTokens = tokenizeWords(hay);
    if (qTokens.length > 0) {
      let hits = 0;
      for (const qt of qTokens) {
        if (hayTokens.some((ht) => ht.includes(qt) || qt.includes(ht))) {
          hits += 1;
        }
      }
      textScore = (hits / qTokens.length) * 0.8;
    }
  }

  if (textScore <= 0.15) return 0;

  if (priceHint !== null) {
    const sell = Number(prod.sellingPrice);
    const mrp = Number(prod.mrp);
    if (Math.abs(sell - priceHint) <= 1 || Math.abs(mrp - priceHint) <= 1) {
      textScore += 0.25;
    }
  }

  return Number(Math.min(1, textScore).toFixed(3));
}

async function resolveCatalogItems(
  storeId: string,
  items: ParsedVoiceItem[],
  intent: VoiceIntentType,
): Promise<{ resolvedItems: VoiceResolvedItem[]; catalogFallback: VoiceCandidateProduct[] }> {
  if (items.length === 0) return { resolvedItems: [], catalogFallback: [] };

  const products = await prisma.product.findMany({
    where: { storeId, isActive: true },
    include: {
      baseUnit: { select: { id: true, symbol: true } },
      inventoryBalance: { select: { onHandQty: true } },
      productUnits: {
        include: { unit: { select: { id: true, code: true, symbol: true } } },
        orderBy: [{ isBase: "desc" }, { factorToBase: "asc" }],
      },
    },
    orderBy: [{ name: "asc" }],
    take: 500,
  });

  const toCandidate = (
    prod: (typeof products)[number],
    unitHint: string | null,
    rawQty: number,
    score: number,
  ): VoiceCandidateProduct => {
    const defaultUnit =
      prod.productUnits.find((u) =>
        intent === "PURCHASE_ENTRY" ? u.isDefaultPurchase : u.isDefaultSale,
      ) ?? prod.productUnits[0];

    const hintedUnit = unitHint
      ? prod.productUnits.find(
          (u) =>
            u.unit.code.toLowerCase() === unitHint.toLowerCase() ||
            u.unit.symbol.toLowerCase() === unitHint.toLowerCase(),
        )
      : undefined;

    // For loose items priced per kg/L, prefer selling in kg/L (with scaled decimal qty like 0.750)
    // unless the gram/ml unit has an explicit unitSellingPrice — avoiding ₹0.145/g rounding drift.
    const preferredUnit =
      hintedUnit &&
      (hintedUnit.unitSellingPrice !== null ||
        hintedUnit.unitId === defaultUnit?.unitId ||
        inferUnitMeasurementDomain(hintedUnit.unit.code) === "COUNT")
        ? hintedUnit
        : defaultUnit ?? hintedUnit;

    const targetCode = preferredUnit?.unit.code ?? prod.baseUnit.symbol;
    const adjustedQty = convertLooseUnitQty(rawQty, unitHint, targetCode);
    const defaultSaleFactor = defaultUnit ? Number(defaultUnit.factorToBase) : 1;
    const preferredFactor = preferredUnit ? Number(preferredUnit.factorToBase) : 1;
    const effectivePrice = preferredUnit?.unitSellingPrice
      ? preferredUnit.unitSellingPrice.toFixed(2)
      : deriveEquivalentUnitPrice(
          prod.sellingPrice,
          defaultSaleFactor,
          preferredFactor,
        ).toFixed(2);

    return {
      id: prod.id,
      name: prod.name,
      brand: prod.brand,
      sku: prod.sku,
      sellingPrice: effectivePrice,
      purchasePrice: prod.purchasePrice.toFixed(2),
      mrp: prod.mrp.toFixed(2),
      taxMode: prod.taxMode,
      gstRate: prod.gstRate.toFixed(2),
      onHandQty: formatFixedQty(prod.inventoryBalance?.onHandQty ?? 0),
      baseUnitSymbol: prod.baseUnit.symbol,
      unitId: preferredUnit?.unitId ?? prod.baseUnitId,
      unitSymbol: preferredUnit?.unit.symbol ?? prod.baseUnit.symbol,
      conversionFactor: preferredUnit ? preferredUnit.factorToBase.toFixed(6) : "1.000000",
      resolvedQty: adjustedQty,
      score,
    };
  };

  const resolvedItems = items.map((item) => {
    const scored = products
      .map((p) => ({
        prod: p,
        score: scoreProductCandidate(item.searchQuery, item.priceHint, p),
      }))
      .filter((x) => x.score >= 0.32)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const candidates: VoiceCandidateProduct[] = scored.map(({ prod, score }) =>
      toCandidate(prod, item.unitHint, item.qty, score),
    );

    const top = candidates[0] ?? null;
    const second = candidates[1] ?? null;
    // Flag ambiguity if multiple matches are within 0.12 score of the top match, or none found
    const isCloseTie = top !== null && second !== null && top.score - second.score < 0.12;
    const ambiguous = top === null || isCloseTie;
    const resolvedQty = top?.resolvedQty ?? item.qty;

    return {
      rawPhrase: item.rawPhrase,
      searchQuery: item.searchQuery,
      qty: resolvedQty,
      unitHint: item.unitHint,
      priceHint: item.priceHint,
      resolved: ambiguous ? null : top,
      candidates,
      ambiguous,
    };
  });

  const needsFallback = resolvedItems.some((r) => r.candidates.length === 0);
  const catalogFallback = needsFallback
    ? products.slice(0, 50).map((p) => toCandidate(p, null, 1, 0))
    : [];

  return { resolvedItems, catalogFallback };
}

function mapExpenseHintToCategory(
  hint: string | null,
  categories: Array<{ id: string; code: string; name: string }>,
): { id: string; name: string; code: string } | null {
  if (categories.length === 0) return null;
  const h = (hint ?? "").toLowerCase();
  const findByCode = (code: string) => categories.find((c) => c.code === code);
  if (/(electric|bijli|light|विज|वीज|बिजली)/i.test(h)) return findByCode("ELECTRICITY") ?? categories[0]!;
  if (/(rent|bhada|भाडे|किराया)/i.test(h)) return findByCode("RENT") ?? categories[0]!;
  if (/(salar|pagar|पगार)/i.test(h)) return findByCode("SALARIES") ?? categories[0]!;
  if (/(transport|freight)/i.test(h)) return findByCode("TRANSPORT") ?? categories[0]!;
  if (/(packag|bag)/i.test(h)) return findByCode("PACKAGING") ?? categories[0]!;
  if (/(internet|wifi|phone)/i.test(h)) return findByCode("INTERNET") ?? categories[0]!;
  if (/(maint|repair)/i.test(h)) return findByCode("MAINTENANCE") ?? categories[0]!;
  const direct = categories.find((c) => c.name.toLowerCase().includes(h));
  return direct ?? findByCode("OTHER") ?? categories[0]!;
}

export async function interpretAndLogVoiceCommand(params: {
  auth: AuthContext;
  transcript: string;
  locale: string;
  recognitionConfidence?: number | null;
}): Promise<VoiceResolutionResponse> {
  const { auth, transcript, locale, recognitionConfidence } = params;

  if (
    recognitionConfidence !== null &&
    recognitionConfidence !== undefined &&
    recognitionConfidence < 0.55
  ) {
    const spoken = "Voice clarity was low. Please repeat clearly or use the manual screen.";
    const log = await prisma.voiceCommandLog.create({
      data: {
        storeId: auth.storeId,
        actorUserId: auth.userId,
        locale,
        transcript,
        recognitionConfidence,
        detectedIntent: "UNKNOWN",
        status: "LOW_CONFIDENCE",
        resolvedSummary: "Low speech confidence (< 55%)",
        spokenResponse: spoken,
      },
    });
    return {
      voiceLogId: log.id,
      transcript,
      locale,
      intent: "UNKNOWN",
      status: "LOW_CONFIDENCE",
      requiresConfirmation: false,
      canUndo: false,
      spokenResponse: spoken,
      summaryTitle: "Low Confidence — Please Repeat",
      clarificationPrompt: spoken,
      parsed: parseVoiceCommand(transcript),
      resolvedItems: [],
      resolvedCustomer: null,
      customerCandidates: [],
      resolvedSupplier: null,
      resolvedExpenseCategory: null,
      salePreview: null,
      readOnlyResult: null,
    };
  }

  const parsed = parseVoiceCommand(transcript);
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: auth.storeId },
    select: { gstRegistrationType: true },
  });

  // Resolve customer if query present
  let resolvedCustomer: VoiceResolutionResponse["resolvedCustomer"] = null;
  let customerCandidates: VoiceResolutionResponse["customerCandidates"] = [];
  if (parsed.customerQuery) {
    const custMatches = await prisma.customer.findMany({
      where: {
        storeId: auth.storeId,
        isActive: true,
        name: { contains: parsed.customerQuery, mode: "insensitive" },
      },
      select: { id: true, name: true, phone: true, currentBalance: true },
      take: 5,
    });
    customerCandidates = custMatches.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      currentBalance: formatFixedMoney(c.currentBalance),
    }));
    if (customerCandidates.length === 1) {
      resolvedCustomer = customerCandidates[0]!;
    }
  }

  // Resolve supplier if query present
  let resolvedSupplier: VoiceResolutionResponse["resolvedSupplier"] = null;
  if (parsed.supplierQuery) {
    const sup = await prisma.supplier.findFirst({
      where: {
        storeId: auth.storeId,
        isActive: true,
        name: { contains: parsed.supplierQuery, mode: "insensitive" },
      },
      select: { id: true, name: true },
    });
    if (sup) resolvedSupplier = sup;
  }

  // Resolve expense category
  let resolvedExpenseCategory: VoiceResolutionResponse["resolvedExpenseCategory"] = null;
  if (parsed.intent === "EXPENSE_ENTRY") {
    const cats = await prisma.expenseCategory.findMany({
      where: { storeId: auth.storeId, isActive: true },
      select: { id: true, code: true, name: true },
    });
    resolvedExpenseCategory = mapExpenseHintToCategory(parsed.expenseCategoryHint, cats);
  }

  // Resolve product catalog items using DB pricing
  let { resolvedItems, catalogFallback } = await resolveCatalogItems(
    auth.storeId,
    parsed.items,
    parsed.intent,
  );

  // If user asked for a customer Udhaar charge with amount only (no product spoken), populate picker options
  if (parsed.intent === "CUSTOMER_CREDIT" && resolvedItems.length === 0) {
    const placeholder = await resolveCatalogItems(
      auth.storeId,
      [{ rawPhrase: "Udhaar item", searchQuery: "item", qty: 1, unitHint: null, priceHint: parsed.amount }],
      parsed.intent,
    );
    resolvedItems = [
      {
        rawPhrase: "Udhaar item",
        searchQuery: "item taken on Udhaar",
        qty: 1,
        unitHint: null,
        priceHint: parsed.amount,
        resolved: null,
        candidates: [],
        ambiguous: true,
      },
    ];
    catalogFallback = placeholder.catalogFallback;
  }

  // Read-only business queries execute immediately
  if (
    parsed.intent === "QUERY_SALES" ||
    parsed.intent === "QUERY_STOCK" ||
    parsed.intent === "QUERY_UDHAAR"
  ) {
    let spokenResponse = "";
    let summaryTitle = "Store Query Result";
    let readOnlyResult: unknown = null;

    if (parsed.intent === "QUERY_SALES") {
      const dash = await getDashboardData(auth, { preset: "today" });
      const salesAmount = dash.profitability?.netRevenue ?? dash.salesActivity.grossBilledTotal;
      readOnlyResult = {
        todayNetRevenue: dash.profitability?.netRevenue ?? null,
        todayBilledTotal: dash.salesActivity.grossBilledTotal,
        completedBillsCount: dash.salesActivity.completedBillsCount,
        cashCollected: dash.collections.cashCollected,
        upiCollected: dash.collections.upiCollected,
        canViewProfit: dash.visibility.canViewPnl,
        grossProfit: dash.profitability?.grossProfit ?? null,
      };
      summaryTitle = `Today's Sales: ₹${salesAmount}`;
      spokenResponse = `Today's sales across ${dash.salesActivity.completedBillsCount} bill(s) total rupees ${salesAmount}. Cash collected is rupees ${dash.collections.cashCollected} and UPI is rupees ${dash.collections.upiCollected}.`;
    } else if (parsed.intent === "QUERY_UDHAAR") {
      if (resolvedCustomer) {
        readOnlyResult = resolvedCustomer;
        summaryTitle = `${resolvedCustomer.name} Udhaar: ₹${resolvedCustomer.currentBalance}`;
        spokenResponse = `${resolvedCustomer.name} has an outstanding Udhaar balance of rupees ${resolvedCustomer.currentBalance}.`;
      } else if (customerCandidates.length > 1) {
        readOnlyResult = { candidates: customerCandidates };
        summaryTitle = "Multiple customers matched";
        spokenResponse = `Multiple customers matched ${parsed.customerQuery}. Please select one from the list.`;
      } else {
        const custSummary = await listCustomers(auth.storeId, {
          isActive: "true",
          page: 1,
          pageSize: 10,
        });
        readOnlyResult = { totalReceivable: custSummary.summary.totalReceivable };
        summaryTitle = `Total Store Udhaar: ₹${custSummary.summary.totalReceivable}`;
        spokenResponse = `Total outstanding customer Udhaar across the store is rupees ${custSummary.summary.totalReceivable}.`;
      }
    } else {
      if (parsed.queryTarget === "LOW_STOCK") {
        const low = await listInventoryBalances(
          auth.storeId,
          { lowStockOnly: "true", zeroOrOutOnly: "false", isActive: "true", page: 1, pageSize: 10 },
          false,
        );
        readOnlyResult = low.items;
        summaryTitle = `${low.items.length} Low-Stock Item(s)`;
        spokenResponse = `There are ${low.items.length} items currently at or below minimum stock.`;
      } else {
        const bal = await listInventoryBalances(
          auth.storeId,
          {
            search: parsed.items[0]?.searchQuery,
            lowStockOnly: "false",
            zeroOrOutOnly: "false",
            isActive: "true",
            page: 1,
            pageSize: 5,
          },
          false,
        );
        readOnlyResult = bal.items;
        if (bal.items.length === 1) {
          const b = bal.items[0]!;
          summaryTitle = `${b.name}: ${b.onHandQty} ${b.baseUnit.symbol}`;
          spokenResponse = `${b.name} has ${b.onHandQty} ${b.baseUnit.symbol} remaining in stock.`;
        } else if (bal.items.length > 1) {
          summaryTitle = `${bal.items.length} matching products`;
          spokenResponse = `Found ${bal.items.length} matching products. Top match ${bal.items[0]!.name} has ${bal.items[0]!.onHandQty} ${bal.items[0]!.baseUnit.symbol}.`;
        } else {
          summaryTitle = "No matching stock found";
          spokenResponse = "No active product matched that stock query.";
        }
      }
    }

    const log = await prisma.voiceCommandLog.create({
      data: {
        storeId: auth.storeId,
        actorUserId: auth.userId,
        locale,
        transcript,
        recognitionConfidence: recognitionConfidence ?? null,
        detectedIntent: parsed.intent,
        status: "EXECUTED",
        resolvedSummary: summaryTitle,
        parsedPayloadJson: parsed as unknown as object,
        spokenResponse,
      },
    });

    return {
      voiceLogId: log.id,
      transcript,
      locale,
      intent: parsed.intent,
      status: "EXECUTED",
      requiresConfirmation: false,
      canUndo: false,
      spokenResponse,
      summaryTitle,
      clarificationPrompt: null,
      parsed,
      resolvedItems,
      resolvedCustomer,
      customerCandidates,
      resolvedSupplier,
      resolvedExpenseCategory,
      salePreview: null,
      readOnlyResult,
    };
  }

  // Transaction Intents: compute clarity & DB pricing preview (NEVER auto-execute writes)
  let status: VoiceCommandStatus = "AWAITING_CONFIRMATION";
  let clarificationPrompt: string | null = null;
  let summaryTitle = "Confirm Transaction";
  let spokenResponse = "";
  let salePreview: VoiceResolutionResponse["salePreview"] = null;

  const hasItemAmbiguity = resolvedItems.some((i) => i.ambiguous);

  if (parsed.intent === "UNKNOWN") {
    status = "NEEDS_CLARIFICATION";
    clarificationPrompt =
      "Command not understood. Try: 'Do ten wale chips add karo', 'Rahul ne 200 rupaye diye', 'Aaj 500 electricity expense', or 'Aaj kitni sale hui?'";
    summaryTitle = "Command Needs Clarification";
    spokenResponse = "Sorry, I did not understand that command. Please try again.";
  } else if (parsed.intent === "ADD_TO_CART" || parsed.intent === "CREATE_SALE") {
    if (resolvedItems.length === 0 || hasItemAmbiguity) {
      status = "NEEDS_CLARIFICATION";
      const missingOrTie = resolvedItems.find((i) => i.ambiguous);
      clarificationPrompt = missingOrTie?.candidates.length
        ? `Multiple catalog items matched "${missingOrTie.searchQuery}". Select the exact item below before adding.`
        : `Could not find a matching active product for "${missingOrTie?.searchQuery ?? transcript}". Select an item manually.`;
      summaryTitle = "Select Exact Product(s)";
      spokenResponse = clarificationPrompt;
    } else if (parsed.paymentMode === "UDHAAR" && !resolvedCustomer) {
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt =
        customerCandidates.length > 1
          ? `Multiple customers matched "${parsed.customerQuery}". Select the customer for Udhaar.`
          : "Customer name is required for Udhaar sales. Please pick a customer.";
      summaryTitle = "Select Customer for Udhaar";
      spokenResponse = clarificationPrompt;
    } else {
      const totals = computePosSaleTotals({
        gstRegistrationType: store.gstRegistrationType,
        billDiscountAmount: 0,
        lines: resolvedItems.map((ri) => ({
          unitQty: ri.qty,
          conversionFactor: ri.resolved!.conversionFactor,
          unitPrice: ri.resolved!.sellingPrice,
          lineDiscountAmount: 0,
          taxMode: ri.resolved!.taxMode,
          gstRate: ri.resolved!.gstRate,
        })),
      });
      salePreview = {
        taxableAmount: formatFixedMoney(totals.taxableAmount),
        taxAmount: formatFixedMoney(totals.taxAmount),
        grandTotal: formatFixedMoney(totals.grandTotal),
        paymentMode: parsed.paymentMode ?? "CART",
      };
      const itemsSummary = resolvedItems
        .map((ri) => `${ri.qty} × ${ri.resolved!.name} (₹${ri.resolved!.sellingPrice})`)
        .join(", ");
      summaryTitle =
        parsed.intent === "ADD_TO_CART"
          ? `Add to Cart: ${itemsSummary}`
          : `Confirm ${parsed.paymentMode ?? "CASH"} Bill — ₹${salePreview.grandTotal}`;
      spokenResponse =
        parsed.intent === "ADD_TO_CART"
          ? `Ready to add ${itemsSummary} to cart for rupees ${salePreview.grandTotal}. Please confirm.`
          : `Confirm ${parsed.paymentMode ?? "cash"} bill for ${itemsSummary}, total rupees ${salePreview.grandTotal}.`;
    }
  } else if (parsed.intent === "CUSTOMER_CREDIT") {
    if (resolvedItems.length > 0 && !hasItemAmbiguity && resolvedCustomer) {
      const totals = computePosSaleTotals({
        gstRegistrationType: store.gstRegistrationType,
        billDiscountAmount: 0,
        lines: resolvedItems.map((ri) => ({
          unitQty: ri.qty,
          conversionFactor: ri.resolved!.conversionFactor,
          unitPrice: ri.resolved!.sellingPrice,
          lineDiscountAmount: 0,
          taxMode: ri.resolved!.taxMode,
          gstRate: ri.resolved!.gstRate,
        })),
      });
      salePreview = {
        taxableAmount: formatFixedMoney(totals.taxableAmount),
        taxAmount: formatFixedMoney(totals.taxAmount),
        grandTotal: formatFixedMoney(totals.grandTotal),
        paymentMode: "UDHAAR",
      };
      summaryTitle = `Confirm Udhaar Sale to ${resolvedCustomer.name} — ₹${salePreview.grandTotal}`;
      spokenResponse = `Confirm adding rupees ${salePreview.grandTotal} Udhaar bill for ${resolvedCustomer.name}.`;
    } else {
      // Accounting rule: credit sales require itemised products so stock & COGS match GL
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt = resolvedCustomer
        ? `${resolvedCustomer.name} (Current Udhaar: ₹${resolvedCustomer.currentBalance}). To keep inventory and accounting accurate, select the product(s) bought for ₹${parsed.amount ?? "0.00"} below.`
        : "Select the customer and the product(s) bought to record an itemized Udhaar credit sale.";
      summaryTitle = "Clarify Products for Udhaar Entry";
      spokenResponse = clarificationPrompt;
    }
  } else if (parsed.intent === "CUSTOMER_REPAYMENT") {
    if (!resolvedCustomer || !parsed.amount || parsed.amount <= 0) {
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt =
        customerCandidates.length > 1
          ? `Multiple customers matched "${parsed.customerQuery}". Pick the exact customer below.`
          : !resolvedCustomer
            ? `Customer "${parsed.customerQuery ?? ""}" was not found. Pick a customer below.`
            : "Repayment amount must be greater than zero.";
      summaryTitle = "Clarify Customer Repayment";
      spokenResponse = clarificationPrompt;
    } else {
      const rem = toDecimal(resolvedCustomer.currentBalance).minus(toDecimal(parsed.amount));
      if (rem.isNegative()) {
        status = "NEEDS_CLARIFICATION";
        clarificationPrompt = `₹${parsed.amount.toFixed(2)} exceeds ${resolvedCustomer.name}'s current Udhaar of ₹${resolvedCustomer.currentBalance}. Adjust amount or check customer.`;
      }
      summaryTitle = `Record Repayment: ${resolvedCustomer.name} paid ₹${parsed.amount.toFixed(2)} (${parsed.paymentMode ?? "CASH"})`;
      spokenResponse = `Confirm repayment of rupees ${parsed.amount.toFixed(2)} from ${resolvedCustomer.name} via ${parsed.paymentMode ?? "cash"}.`;
    }
  } else if (parsed.intent === "EXPENSE_ENTRY") {
    if (!parsed.amount || parsed.amount <= 0 || !resolvedExpenseCategory) {
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt = "Specify a valid expense amount (> ₹0) and confirm expense category.";
      summaryTitle = "Clarify Expense Entry";
      spokenResponse = clarificationPrompt;
    } else {
      summaryTitle = `Record Expense: ${resolvedExpenseCategory.name} — ₹${parsed.amount.toFixed(2)} (${parsed.paymentMode ?? "CASH"})`;
      spokenResponse = `Confirm ${resolvedExpenseCategory.name} expense of rupees ${parsed.amount.toFixed(2)} via ${parsed.paymentMode ?? "cash"}.`;
    }
  } else if (parsed.intent === "STOCK_ADJUSTMENT") {
    if (resolvedItems.length === 0 || hasItemAmbiguity) {
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt = "Select the exact catalog product for this stock adjustment.";
      summaryTitle = "Clarify Stock Adjustment";
      spokenResponse = clarificationPrompt;
    } else {
      const it = resolvedItems[0]!;
      summaryTitle = `${parsed.stockDirection ?? "ADJUSTMENT_IN"}: ${it.qty} ${it.resolved!.unitSymbol} ${it.resolved!.name}`;
      spokenResponse = `Confirm stock adjustment of ${it.qty} ${it.resolved!.unitSymbol} for ${it.resolved!.name}.`;
    }
  } else if (parsed.intent === "PURCHASE_ENTRY") {
    if (!resolvedSupplier || resolvedItems.length === 0 || hasItemAmbiguity) {
      status = "NEEDS_CLARIFICATION";
      clarificationPrompt = !resolvedSupplier
        ? "Select the active supplier and confirm product lines for purchase inward."
        : "Select the exact catalog product(s) to record this supplier purchase.";
      summaryTitle = "Clarify Supplier Purchase";
      spokenResponse = clarificationPrompt;
    } else {
      const it = resolvedItems[0]!;
      summaryTitle = `Record Purchase from ${resolvedSupplier.name}: ${it.qty} ${it.resolved!.unitSymbol} ${it.resolved!.name}`;
      spokenResponse = `Confirm purchase inward from ${resolvedSupplier.name} for ${it.qty} ${it.resolved!.unitSymbol} of ${it.resolved!.name}.`;
    }
  } else if (parsed.intent === "CANCEL_LAST") {
    const canVoid = hasPermission(auth.role, "pos:void_sale") || auth.role === "OWNER";
    summaryTitle = canVoid
      ? "Confirm Undo / Void Last Voice Transaction"
      : "Voiding requires Manager or Owner permission";
    if (!canVoid) status = "NEEDS_CLARIFICATION";
    spokenResponse = summaryTitle;
  }

  const log = await prisma.voiceCommandLog.create({
    data: {
      storeId: auth.storeId,
      actorUserId: auth.userId,
      locale,
      transcript,
      recognitionConfidence: recognitionConfidence ?? null,
      detectedIntent: parsed.intent,
      status,
      resolvedSummary: summaryTitle,
      parsedPayloadJson: {
        parsed,
        resolvedItems,
        resolvedCustomer,
        resolvedSupplier,
        resolvedExpenseCategory,
        salePreview,
      } as unknown as object,
      spokenResponse,
    },
  });

  return {
    voiceLogId: log.id,
    transcript,
    locale,
    intent: parsed.intent,
    status,
    requiresConfirmation: status === "AWAITING_CONFIRMATION",
    canUndo: false,
    spokenResponse,
    summaryTitle,
    clarificationPrompt,
    parsed,
    resolvedItems,
    resolvedCustomer,
    customerCandidates,
    resolvedSupplier,
    resolvedExpenseCategory,
    salePreview,
    readOnlyResult: null,
    catalogFallback,
  };
}
