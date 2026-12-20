import { z } from "zod";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney } from "@/shared/decimal/money";
import { validationError } from "@/shared/errors/domain-error";

export const extractInvoiceRequestSchema = z
  .object({
    rawText: z.string().trim().max(50_000).optional(),
    fileBase64: z.string().max(6_000_000).optional(),
    mimeType: z
      .enum(["image/jpeg", "image/png", "image/webp", "application/pdf"])
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.rawText && !v.fileBase64) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide invoice text/CSV or upload an invoice image/PDF",
      });
    }
    if (v.fileBase64 && !v.mimeType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["mimeType"],
        message: "mimeType is required when uploading fileBase64",
      });
    }
  });

export interface RawExtractedInvoiceLine {
  rawDescription: string;
  qty: string;
  unitPrice: string;
  gstRate: string;
}

export interface RawExtractedInvoice {
  extractionMode: "GEMINI_VISION" | "DETERMINISTIC_TEXT";
  supplierName: string | null;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  items: RawExtractedInvoiceLine[];
}

export interface MatchedInvoiceDraftLine extends RawExtractedInvoiceLine {
  matchedProductId: string | null;
  matchedProductName: string | null;
  matchedProductSku: string | null;
  matchedUnitId: string | null;
  matchedUnitSymbol: string | null;
  confidence: number;
  needsReview: boolean;
}

export interface VerifiedPurchaseDraftExtraction {
  extractionMode: RawExtractedInvoice["extractionMode"];
  supplierName: string | null;
  supplierGstin: string | null;
  matchedSupplierId: string | null;
  matchedSupplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  items: MatchedInvoiceDraftLine[];
  matchedCount: number;
  unmatchedCount: number;
}

const GSTIN_REGEX = /\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/;
const INV_NO_REGEX = /(?:invoice|inv|bill)\s*(?:no\.?|number|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,30})/i;
const DATE_DMY_REGEX = /\b(\d{2})[\/\-](\d{2})[\/\-](20\d{2})\b/;
const DATE_ISO_REGEX = /\b(20\d{2})-(\d{2})-(\d{2})\b/;

/**
 * Deterministically parses pasted supplier invoice text, WhatsApp bill lists,
 * or CSV lines without requiring an external AI service.
 */
export function parseInvoiceTextDeterministically(rawText: string): RawExtractedInvoice {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const gstinMatch = rawText.match(GSTIN_REGEX);
  const invMatch = rawText.match(INV_NO_REGEX);

  let invoiceDate: string | null = null;
  const isoMatch = rawText.match(DATE_ISO_REGEX);
  if (isoMatch) {
    invoiceDate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  } else {
    const dmyMatch = rawText.match(DATE_DMY_REGEX);
    if (dmyMatch) {
      invoiceDate = `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    }
  }

  let supplierName: string | null = null;
  for (const line of lines.slice(0, 6)) {
    if (
      /^(from|supplier|vendor|m\/s)\s*[:\-]/i.test(line)
    ) {
      supplierName = line.replace(/^(from|supplier|vendor|m\/s)\s*[:\-]\s*/i, "").trim();
      break;
    }
  }
  if (!supplierName && lines[0] && !INV_NO_REGEX.test(lines[0]) && !GSTIN_REGEX.test(lines[0])) {
    const first = lines[0].replace(/^(tax\s+invoice|invoice)\s*[:\-]?/i, "").trim();
    if (first.length >= 3 && first.length <= 80 && !/^\d/.test(first)) {
      supplierName = first;
    }
  }

  const items: RawExtractedInvoiceLine[] = [];

  for (const line of lines) {
    // Skip obvious metadata/header/total lines
    if (
      /^(invoice|bill|gstin|date|total|subtotal|grand\s*total|item\s*,|product\s*,|sr\.?\s*no)/i.test(
        line,
      )
    ) {
      continue;
    }

    // 1. Delimited format: CSV, pipe, or tab -> Description, Qty, Rate[, GST%]
    const sepMatch = line.match(
      /^([^,|\t]{2,}?)\s*[,|\t]\s*(\d+(?:\.\d{1,3})?)\s*[,|\t]\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d{1,2})?)(?:\s*[,|\t]\s*(\d+(?:\.\d{1,2})?)%?)?$/i,
    );
    if (sepMatch) {
      items.push({
        rawDescription: sepMatch[1]!.trim(),
        qty: sepMatch[2]!,
        unitPrice: Number(sepMatch[3]!).toFixed(2),
        gstRate: sepMatch[4] ? Number(sepMatch[4]).toFixed(2) : "0.00",
      });
      continue;
    }

    // 2. Space-aligned line -> [optional index.] Description   Qty [unit]   Rate   [GST%]
    const spaceMatch = line.match(
      /^(?:\d+[\.\)]\s*)?(.{2,}?)\s+(\d+(?:\.\d{1,3})?)\s*(?:pcs|pkt|kg|box|ctn|l|ml|bag|btl|nos)?\s+(?:x|@|rs\.?|₹)?\s*(\d+(?:\.\d{1,2})?)(?:\s+(\d+(?:\.\d{1,2})?)%)?$/i,
    );
    if (spaceMatch) {
      const desc = spaceMatch[1]!.trim();
      if (/^(cgst|sgst|igst|tax|round\s*off|discount)/i.test(desc)) continue;
      items.push({
        rawDescription: desc,
        qty: spaceMatch[2]!,
        unitPrice: Number(spaceMatch[3]!).toFixed(2),
        gstRate: spaceMatch[4] ? Number(spaceMatch[4]).toFixed(2) : "0.00",
      });
    }
  }

  return {
    extractionMode: "DETERMINISTIC_TEXT",
    supplierName,
    supplierGstin: gstinMatch ? gstinMatch[1]! : null,
    invoiceNumber: invMatch ? invMatch[1]!.trim() : null,
    invoiceDate,
    items,
  };
}

async function extractInvoiceWithGemini(
  fileBase64: string,
  mimeType: string,
): Promise<RawExtractedInvoice> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw validationError(
      "Image/PDF OCR requires GEMINI_API_KEY in server environment. Paste invoice text or CSV lines to parse locally without an AI key.",
    );
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = [
    "Extract structured Indian GST supplier purchase invoice details as pure JSON.",
    "Return object with keys: supplierName (string|null), supplierGstin (string|null), invoiceNumber (string|null), invoiceDate (YYYY-MM-DD|null),",
    "items: array of { rawDescription: string, qty: string, unitPrice: string, gstRate: string }.",
    "Do not invent items that are not printed on the invoice.",
  ].join(" ");

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: fileBase64 } },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json" },
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!res.ok) {
    throw validationError(`Gemini OCR API returned HTTP ${res.status}`);
  }

  const payload = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawJsonText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
  const parsed = JSON.parse(rawJsonText) as Partial<RawExtractedInvoice>;

  const safeItems: RawExtractedInvoiceLine[] = Array.isArray(parsed.items)
    ? parsed.items
        .filter((it) => it && typeof it.rawDescription === "string")
        .map((it) => ({
          rawDescription: String(it.rawDescription).trim(),
          qty: Number(it.qty) > 0 ? String(Number(it.qty)) : "1",
          unitPrice: Number(it.unitPrice) >= 0 ? Number(it.unitPrice).toFixed(2) : "0.00",
          gstRate: Number(it.gstRate) >= 0 ? Number(it.gstRate).toFixed(2) : "0.00",
        }))
    : [];

  return {
    extractionMode: "GEMINI_VISION",
    supplierName: parsed.supplierName ?? null,
    supplierGstin: parsed.supplierGstin ?? null,
    invoiceNumber: parsed.invoiceNumber ?? null,
    invoiceDate: parsed.invoiceDate ?? null,
    items: safeItems,
  };
}

function tokenize(str: string): string[] {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function scoreMatch(queryTokens: string[], targetText: string, sku: string, barcode: string | null): number {
  const joinedQuery = queryTokens.join(" ");
  if (barcode && joinedQuery.includes(barcode.toLowerCase())) return 1;
  if (sku && joinedQuery.includes(sku.toLowerCase())) return 0.98;
  const targetTokens = new Set(tokenize(targetText));
  if (queryTokens.length === 0 || targetTokens.size === 0) return 0;
  let hits = 0;
  for (const tok of queryTokens) {
    if (targetTokens.has(tok)) hits += 1;
  }
  return Number((hits / Math.max(queryTokens.length, targetTokens.size)).toFixed(2));
}

export async function extractAndMatchPurchaseInvoice(
  storeId: string,
  input: z.infer<typeof extractInvoiceRequestSchema>,
): Promise<VerifiedPurchaseDraftExtraction> {
  const raw = input.fileBase64
    ? await extractInvoiceWithGemini(input.fileBase64, input.mimeType!)
    : parseInvoiceTextDeterministically(input.rawText!);

  if (raw.items.length === 0) {
    throw validationError(
      "Could not detect any itemized product lines (Name, Qty, Rate). Try comma-separated lines like: Amul Butter 500g, 5, 250.00, 12",
    );
  }

  const suppliers = await prisma.supplier.findMany({
    where: { storeId, isActive: true },
    select: { id: true, name: true, gstin: true },
  });

  let matchedSupplier = raw.supplierGstin
    ? suppliers.find(
        (s) => s.gstin && s.gstin.toUpperCase() === raw.supplierGstin!.toUpperCase(),
      ) ?? null
    : null;

  if (!matchedSupplier && raw.supplierName) {
    const qTokens = tokenize(raw.supplierName);
    let bestScore = 0;
    for (const s of suppliers) {
      const sc = scoreMatch(qTokens, s.name, "", null);
      if (sc > bestScore && sc >= 0.4) {
        bestScore = sc;
        matchedSupplier = s;
      }
    }
  }

  const products = await prisma.product.findMany({
    where: { storeId, isActive: true },
    select: {
      id: true,
      name: true,
      brand: true,
      sku: true,
      barcode: true,
      gstRate: true,
      defaultPurchaseUnitId: true,
      defaultPurchaseUnit: { select: { symbol: true } },
    },
  });

  const matchedItems: MatchedInvoiceDraftLine[] = raw.items.map((item) => {
    const qTokens = tokenize(item.rawDescription);
    let bestProd: (typeof products)[number] | null = null;
    let bestScore = 0;

    for (const p of products) {
      const score = scoreMatch(
        qTokens,
        `${p.name} ${p.brand ?? ""}`,
        p.sku,
        p.barcode,
      );
      if (score > bestScore) {
        bestScore = score;
        bestProd = p;
      }
    }

    const accepted = bestProd && bestScore >= 0.35 ? bestProd : null;
    const confidence = accepted ? bestScore : bestScore;

    return {
      rawDescription: item.rawDescription,
      qty: item.qty,
      unitPrice: formatFixedMoney(Number(item.unitPrice)),
      gstRate: accepted && Number(item.gstRate) === 0
        ? accepted.gstRate.toFixed(2)
        : Number(item.gstRate).toFixed(2),
      matchedProductId: accepted?.id ?? null,
      matchedProductName: accepted?.name ?? null,
      matchedProductSku: accepted?.sku ?? null,
      matchedUnitId: accepted?.defaultPurchaseUnitId ?? null,
      matchedUnitSymbol: accepted?.defaultPurchaseUnit.symbol ?? null,
      confidence,
      needsReview: !accepted || confidence < 0.7,
    };
  });

  const matchedCount = matchedItems.filter((i) => i.matchedProductId !== null).length;

  return {
    extractionMode: raw.extractionMode,
    supplierName: raw.supplierName,
    supplierGstin: raw.supplierGstin,
    matchedSupplierId: matchedSupplier?.id ?? null,
    matchedSupplierName: matchedSupplier?.name ?? null,
    invoiceNumber: raw.invoiceNumber,
    invoiceDate: raw.invoiceDate,
    items: matchedItems,
    matchedCount,
    unmatchedCount: matchedItems.length - matchedCount,
  };
}
