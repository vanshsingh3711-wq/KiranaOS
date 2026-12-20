import type { VoiceIntentType } from "@prisma/client";

export type VoicePaymentMode = "CASH" | "UPI" | "CARD" | "UDHAAR";

export interface ParsedVoiceItem {
  rawPhrase: string;
  searchQuery: string;
  qty: number;
  unitHint: string | null;
  priceHint: number | null;
}

export interface ParsedVoiceCommand {
  normalizedText: string;
  intent: VoiceIntentType;
  confidence: number;
  items: ParsedVoiceItem[];
  paymentMode: VoicePaymentMode | null;
  customerQuery: string | null;
  supplierQuery: string | null;
  expenseCategoryHint: string | null;
  stockDirection: "ADJUSTMENT_IN" | "ADJUSTMENT_OUT" | "DAMAGE_WRITE_OFF" | "EXPIRY_WRITE_OFF" | null;
  amount: number | null;
  queryTarget: "SALES" | "CASH_UPI" | "STOCK" | "LOW_STOCK" | "UDHAAR" | null;
  notes: string;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

const NUMBER_WORDS: Record<string, number> = {
  // Fractional / common Kirana measures
  aadha: 0.5,
  ardha: 0.5,
  half: 0.5,
  आधा: 0.5,
  अर्धा: 0.5,
  paav: 0.25,
  pav: 0.25,
  pao: 0.25,
  quarter: 0.25,
  पाव: 0.25,
  पावशे: 0.25,
  sava: 1.25,
  sawa: 1.25,
  सवा: 1.25,
  paune: 0.75,
  पौने: 0.75,
  पाऊण: 0.75,
  dedh: 1.5,
  didh: 1.5,
  डेढ़: 1.5,
  दीड: 1.5,
  dhai: 2.5,
  ढाई: 2.5,
  अडीच: 2.5,
  // 1..20 English / Hinglish / Hindi / Marathi
  a: 1,
  an: 1,
  one: 1,
  ek: 1,
  yeka: 1,
  एक: 1,
  two: 2,
  do: 2,
  don: 2,
  दो: 2,
  दोन: 2,
  three: 3,
  teen: 3,
  tin: 3,
  तीन: 3,
  four: 4,
  char: 4,
  chaar: 4,
  चार: 4,
  five: 5,
  paanch: 5,
  panch: 5,
  pach: 5,
  पांच: 5,
  पाच: 5,
  six: 6,
  chhah: 6,
  chhe: 6,
  saha: 6,
  छह: 6,
  सहा: 6,
  seven: 7,
  saat: 7,
  sat: 7,
  सात: 7,
  eight: 8,
  aath: 8,
  ath: 8,
  आठ: 8,
  nine: 9,
  nau: 9,
  nav: 9,
  नौ: 9,
  नऊ: 9,
  ten: 10,
  das: 10,
  daha: 10,
  दस: 10,
  दहा: 10,
  eleven: 11,
  gyarah: 11,
  akra: 11,
  ग्यारह: 11,
  अकरा: 11,
  twelve: 12,
  barah: 12,
  bara: 12,
  बारह: 12,
  बारा: 12,
  fifteen: 15,
  pandrah: 15,
  pandhra: 15,
  पंद्रह: 15,
  पंधरा: 15,
  twenty: 20,
  bees: 20,
  vis: 20,
  बीस: 20,
  वीस: 20,
  twentyfive: 25,
  pachchis: 25,
  panchvis: 25,
  पच्चीस: 25,
  पंचवीस: 25,
  thirty: 30,
  tees: 30,
  tis: 30,
  तीस: 30,
  forty: 40,
  chalis: 40,
  challis: 40,
  चालीस: 40,
  चाळीस: 40,
  fifty: 50,
  pachas: 50,
  pannas: 50,
  पचास: 50,
  पन्नास: 50,
  hundred: 100,
  sau: 100,
  shambhar: 100,
  सौ: 100,
  शंभर: 100,
  twohundred: 200,
  fivehundred: 500,
  thousand: 1000,
  hazaar: 1000,
  hajar: 1000,
  हजार: 1000,
};

const UNIT_SYNONYMS: Record<string, string> = {
  kg: "kg",
  kgs: "kg",
  kilo: "kg",
  kilogram: "kg",
  किलो: "kg",
  किलोग्रॅम: "kg",
  g: "g",
  gm: "g",
  gms: "g",
  grm: "g",
  gram: "g",
  grams: "g",
  ग्राम: "g",
  ग्रॅम: "g",
  l: "L",
  ltr: "L",
  liter: "L",
  litre: "L",
  लिटर: "L",
  लीटर: "L",
  ml: "ml",
  मिली: "ml",
  pkt: "pkt",
  packet: "pkt",
  packets: "pkt",
  puda: "pkt",
  pudi: "pkt",
  पैकेट: "pkt",
  पॅकेट: "pkt",
  box: "box",
  boxes: "box",
  dabba: "box",
  peti: "box",
  बॉक्स: "box",
  पेटी: "box",
  ctn: "ctn",
  carton: "ctn",
  pcs: "pcs",
  pc: "pcs",
  piece: "pcs",
  pieces: "pcs",
  nag: "pcs",
  नग: "pcs",
  dz: "dz",
  dozen: "dz",
  darjan: "dz",
  दर्जन: "dz",
};

const FILLER_TOKENS = new Set([
  "add",
  "karo",
  "kar",
  "kardo",
  "daalo",
  "dalo",
  "lagao",
  "bill",
  "me",
  "mein",
  "madhe",
  "madhye",
  "ke",
  "ka",
  "ki",
  "ko",
  "to",
  "the",
  "please",
  "banao",
  "banado",
  "sale",
  "sell",
  "sold",
  "de",
  "do",
  "dena",
  "dya",
  "tak",
  "taka",
  "stock",
  "badhao",
  "badha",
  "increase",
  "purchase",
  "khata",
  "khate",
  "udhaar",
  "udhar",
  "baaki",
  "baki",
  "cash",
  "nagad",
  "upi",
  "gpay",
  "phonepe",
  "paytm",
  "card",
  "wala",
  "wale",
  "wali",
  "rs",
  "rupaye",
  "rupees",
  "rupye",
  "rupiye",
  "रुपये",
  "आणि",
  "और",
  "टाका",
  "करा",
  "द्या",
]);

export function normalizeVoiceTranscript(raw: string): string {
  let out = raw.trim();
  for (const [dev, asc] of Object.entries(DEVANAGARI_DIGITS)) {
    out = out.replaceAll(dev, asc);
  }
  return out.replace(/\s+/g, " ").trim();
}

function parseLeadingNumberToken(tok: string): number | null {
  const clean = tok.toLowerCase().replace(/[,।.?!]/g, "");
  if (!clean) return null;
  if (/^\d+(?:\.\d{1,3})?$/.test(clean)) {
    return Number(clean);
  }
  return NUMBER_WORDS[clean] ?? null;
}

function extractAmountsNearCurrency(lower: string): number | null {
  // Match "<num> rupaye/rupees/rs/रुपये" or "₹ <num>" or "<num> ka/ke"
  const m1 = lower.match(
    /(?:₹|rs\.?)\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:rupaye|rupees|rupye|rupiye|rs\.?|रुपये|रुपया|का|के)\b/i,
  );
  if (m1) {
    return Number(m1[1] ?? m1[2]);
  }
  const tokens = lower.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const val = parseLeadingNumberToken(tokens[i]!);
    if (val !== null) {
      const next = tokens[i + 1]?.replace(/[.,?!]/g, "") ?? "";
      if (/^(rupaye|rupees|rupye|rupiye|rs|रुपये|ka|ke)$/i.test(next)) {
        return val;
      }
    }
  }
  // Fallback: standalone number in text
  const anyNum = lower.match(/\b(\d+(?:\.\d{1,2})?)\b/);
  return anyNum ? Number(anyNum[1]) : null;
}

function detectPaymentMode(lower: string): VoicePaymentMode | null {
  if (/(udhaar|udhar|khate\s+mein|khate\s+me|credit|बाकी|उधार|खात्यात)/i.test(lower)) {
    return "UDHAAR";
  }
  if (/(upi|gpay|google\s*pay|phonepe|paytm|qr|online|यूपीआय)/i.test(lower)) {
    return "UPI";
  }
  if (/(card|debit|swipe|कार्ड)/i.test(lower)) {
    return "CARD";
  }
  if (/(cash|nagad|rokda|रोख|नकद|कॅश|रोकड)/i.test(lower)) {
    return "CASH";
  }
  return null;
}

function extractCustomerNameBeforeKeywords(text: string): string | null {
  const m = text.match(
    /^([a-z\u0900-\u097f]+(?:\s+[a-z\u0900-\u097f]+){0,2}?)\s+(?:ke\s+khate|ko|ne|ka\s+kitna|paid|gave|ने|चा|चे|के\s+खाते|का\s+कितना)/i,
  );
  if (m?.[1]) {
    const candidate = m[1].trim();
    if (!/^(aaj|today|आज|total|kitna|kitni)$/i.test(candidate)) {
      return candidate;
    }
  }
  const mAfter = text.match(/\b(?:to|for|from)\s+([a-z\u0900-\u097f]+(?:\s+[a-z\u0900-\u097f]+)?)/i);
  return mAfter?.[1]?.trim() ?? null;
}

function parseItemClauses(text: string): ParsedVoiceItem[] {
  const cleaned = text
    .replace(/\b(?:cash|nagad|upi|gpay|phonepe|paytm|card|udhaar|udhar|credit)\s*(?:mein|me|se|madhe|में|मध्ये)?/gi, " ")
    .replace(/\b(?:add\s+karo|karo|kar\s+do|add\s+to\s+bill|bill\s+banao|daalo|tak|टाका|करा|अॅड)\b/gi, " ")
    .replace(/\b[a-z\u0900-\u097f]+\s+(?:ke\s+khate\s+mein|ke\s+khate\s+me|के\s+खाते\s+में)\b/gi, " ")
    .replace(
      /\b(\d+(?:\.\d{1,3})?)\s*(kg|kgs|kilo|kilogram|g|gm|gms|gram|grams|l|ltr|liter|litre|ml|pkt|packet|packets|box|boxes|pcs|pc|piece|pieces|dz|dozen)\b/gi,
      "$1 $2",
    )
    .replace(/\s+/g, " ")
    .trim();

  const clauses = cleaned
    .split(/(?:\s+(?:aur|and|ani|आणि|और)\s+|,)/i)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  const items: ParsedVoiceItem[] = [];

  for (const clause of clauses) {
    const rawTokens = clause.split(/\s+/);
    let qty = 1;
    let qtyExplicit = false;
    let unitHint: string | null = null;
    let priceHint: number | null = null;
    let productWords: string[] = [];
    let phraseStartIdx = 0;

    const flushCurrent = (endIdxExclusive: number) => {
      const searchQuery = productWords.join(" ").trim();
      if (searchQuery.length >= 2) {
        items.push({
          rawPhrase: rawTokens.slice(phraseStartIdx, endIdxExclusive).join(" ").trim() || clause,
          searchQuery,
          qty: qty > 0 ? qty : 1,
          unitHint,
          priceHint,
        });
      }
      qty = 1;
      qtyExplicit = false;
      unitHint = null;
      priceHint = null;
      productWords = [];
      phraseStartIdx = endIdxExclusive;
    };

    const hasRemainingProductWords = (fromIdx: number): boolean => {
      for (let j = fromIdx; j < rawTokens.length; j++) {
        const w = (rawTokens[j] ?? "").toLowerCase().replace(/[,।.?!]/g, "");
        if (!w) continue;
        if (UNIT_SYNONYMS[w] || FILLER_TOKENS.has(w)) continue;
        if (parseLeadingNumberToken(w) !== null) continue;
        return true;
      }
      return false;
    };

    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i]!;
      const lowerTok = tok.toLowerCase().replace(/[,।.?!]/g, "");
      if (!lowerTok) continue;

      const prevTok = (rawTokens[i - 1] ?? "").toLowerCase().replace(/[,।.?!]/g, "");
      const nextTok = (rawTokens[i + 1] ?? "").toLowerCase().replace(/[,।.?!]/g, "");
      const numVal = parseLeadingNumberToken(lowerTok);

      // 1. Detect "<price> wale/wala/wali/rupaye wala" pattern (e.g., "10 wale", "70 wala")
      if (
        numVal !== null &&
        /^(wale|wala|wali|rupaye|rupees|rs|वाला|वाले|वाली)$/i.test(nextTok)
      ) {
        priceHint = numVal;
        i += 1;
        if (
          /^(rupaye|rupees|rs)$/i.test(nextTok) &&
          /^(wale|wala|wali)$/i.test((rawTokens[i + 1] ?? "").toLowerCase().replace(/[,।.?!]/g, ""))
        ) {
          i += 1;
        }
        continue;
      }

      // 2. Unit token (also absorbs consecutive duplicate unit synonyms like "5kg kilo")
      if (UNIT_SYNONYMS[lowerTok]) {
        if (!unitHint) {
          unitHint = UNIT_SYNONYMS[lowerTok]!;
        }
        continue;
      }

      // 3. Disambiguate Hindi verb "do" vs number 2
      if (lowerTok === "do" && (prevTok === "kar" || prevTok === "de" || prevTok === "bhi")) {
        continue;
      }

      // 4. Number token (leading qty, trailing "<product> <qty> <unit>", or new run-on item)
      if (numVal !== null) {
        const nextIsUnit = Boolean(UNIT_SYNONYMS[nextTok]);
        const moreWordsAhead = hasRemainingProductWords(i + 1);

        if (productWords.length === 0) {
          if (!qtyExplicit) {
            qty = numVal;
            qtyExplicit = true;
          }
          continue;
        }

        // Trailing "<qty> <unit>" after product name when no leading qty was given (e.g. "fortune oil 1 litre")
        if (!qtyExplicit && nextIsUnit && !moreWordsAhead) {
          qty = numVal;
          qtyExplicit = true;
          continue;
        }

        // Trailing pack size when a leading qty was ALREADY consumed (e.g. "2 Amul Gold Milk 1L")
        if (qtyExplicit && nextIsUnit && !moreWordsAhead) {
          if (!unitHint && UNIT_SYNONYMS[nextTok]) {
            unitHint = UNIT_SYNONYMS[nextTok]!;
          }
          i += 1;
          continue;
        }

        // Run-on boundary: previous item had product words AND another item follows (e.g. "... dal 5 kg rice ...")
        if (moreWordsAhead) {
          flushCurrent(i);
          qty = numVal;
          qtyExplicit = true;
          continue;
        }

        // Trailing bare number after product with no more words: preserve in productWords (e.g. "70g" / "10")
        productWords.push(tok.replace(/[.,।?!]/g, ""));
        continue;
      }

      // 5. Common filler words ("add", "karo", "cash", etc.)
      if (FILLER_TOKENS.has(lowerTok)) {
        continue;
      }

      // If previous item ended with "<price> wala" and a brand-new item starts without a number
      if (priceHint !== null && productWords.length > 0) {
        flushCurrent(i);
      }

      productWords.push(tok.replace(/[.,।?!]/g, ""));
    }

    flushCurrent(rawTokens.length);
  }

  return items;
}

export function parseVoiceCommand(rawTranscript: string): ParsedVoiceCommand {
  const normalized = normalizeVoiceTranscript(rawTranscript);
  const lower = normalized.toLowerCase();
  const paymentMode = detectPaymentMode(lower);
  const amount = extractAmountsNearCurrency(lower);

  // 1. Undo / Cancel last voice command
  if (/(undo|cancel\s+last|pichhla\s+cancel|रद्द\s+करा|मागील\s+रद्द|वापस\s+लो)/i.test(lower)) {
    return {
      normalizedText: normalized,
      intent: "CANCEL_LAST",
      confidence: 0.9,
      items: [],
      paymentMode: null,
      customerQuery: null,
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount: null,
      queryTarget: null,
      notes: "Undo last voice transaction",
    };
  }

  // 2. Read-only Business Queries
  if (/(kitni\s+sale|today'?s?\s+sale|aaj\s+ki\s+sale|aaj\s+kitni\s+vikri|विक्री\s+झाली|कितनी\s+सेल|kitna\s+cash|upi\s+collection)/i.test(lower)) {
    return {
      normalizedText: normalized,
      intent: "QUERY_SALES",
      confidence: 0.95,
      items: [],
      paymentMode: null,
      customerQuery: null,
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount: null,
      queryTarget: /(cash|upi)/i.test(lower) ? "CASH_UPI" : "SALES",
      notes: "Read-only daily sales / collections query",
    };
  }

  if (/(kitna\s+stock|stock\s+bacha|remaining\s+stock|low\s+stock|कितना\s+स्टॉक|किती\s+स्टॉक|माल\s+बचा)/i.test(lower)) {
    const lowStockOnly = /\blow\s+stock\b/i.test(lower);
    const stockItemPhrase = normalized
      .replace(/\b(kitna|kitni|stock|bacha|hai|remaining|of|available|kya|स्टॉक|कितना|बचा|है|किती)\b/gi, " ")
      .replace(/[?।!]/g, "")
      .trim();
    return {
      normalizedText: normalized,
      intent: "QUERY_STOCK",
      confidence: 0.92,
      items:
        !lowStockOnly && stockItemPhrase.length >= 2
          ? [{ rawPhrase: stockItemPhrase, searchQuery: stockItemPhrase, qty: 1, unitHint: null, priceHint: null }]
          : [],
      paymentMode: null,
      customerQuery: null,
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount: null,
      queryTarget: lowStockOnly ? "LOW_STOCK" : "STOCK",
      notes: "Read-only inventory stock query",
    };
  }

  if (/(kitna\s+udhaar|kitna\s+udhar|outstanding\s+credit|total\s+udhaar|बाकी\s+है|उधार\s+बाकी|येणे\s+बाकी)/i.test(lower)) {
    return {
      normalizedText: normalized,
      intent: "QUERY_UDHAAR",
      confidence: 0.93,
      items: [],
      paymentMode: null,
      customerQuery: extractCustomerNameBeforeKeywords(normalized),
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount: null,
      queryTarget: "UDHAAR",
      notes: "Read-only customer Udhaar receivable query",
    };
  }

  // 3. Customer Repayment ("Rahul ne 200 rupaye diye", "Rahul paid 200", "राहुल ने २०० रुपये दिले")
  if (/((?:ne|ने)\s+.+\s*(?:diye|jama|diya|दिए|दिले)|paid|repayment|received\s+from|udhaar\s+jama)/i.test(lower)) {
    return {
      normalizedText: normalized,
      intent: "CUSTOMER_REPAYMENT",
      confidence: amount && amount > 0 ? 0.94 : 0.65,
      items: [],
      paymentMode: paymentMode === "UDHAAR" ? "CASH" : paymentMode ?? "CASH",
      customerQuery: extractCustomerNameBeforeKeywords(normalized),
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount,
      queryTarget: null,
      notes: "Customer Udhaar repayment via voice",
    };
  }

  // 4. Customer Credit Addition ("Rahul ke khate mein 100 rupaye jodo" or "Rahul ke khate mein 2 biscuit jodo")
  if (/(ke\s+khate\s+mein|ke\s+khate\s+me|के\s+खाते\s+में|खात्यात\s+जोडा|khate\s+me\s+jodo)/i.test(lower)) {
    const hasCurrencyExplicit = /(rupaye|rupees|rs\.?|₹|रुपये)/i.test(lower);
    const items = hasCurrencyExplicit ? [] : parseItemClauses(normalized);
    return {
      normalizedText: normalized,
      intent: "CUSTOMER_CREDIT",
      confidence: 0.9,
      items,
      paymentMode: "UDHAAR",
      customerQuery: extractCustomerNameBeforeKeywords(normalized),
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount,
      queryTarget: null,
      notes: "Customer Udhaar charge via voice",
    };
  }

  // 5. Expense Entry ("Aaj 500 rupaye electricity expense", "200 rent kharch")
  if (/(expense|kharch|kharcha|खर्च|भाडे|विज|वीज|बिजली|pagar|salary|transport|rent|electricity|maintenance)/i.test(lower)) {
    const catKeywords = normalized.match(
      /(electricity|bijli|light\s*bill|विज|वीज|बिजली|rent|bhada|भाडे|किराया|salary|salaries|pagar|पगार|transport|bhade|freight|packaging|carry\s*bag|internet|wifi|phone|maintenance|repair)/i,
    );
    return {
      normalizedText: normalized,
      intent: "EXPENSE_ENTRY",
      confidence: amount && amount > 0 ? 0.92 : 0.6,
      items: [],
      paymentMode: paymentMode === "UDHAAR" ? "CASH" : paymentMode ?? "CASH",
      customerQuery: null,
      supplierQuery: null,
      expenseCategoryHint: catKeywords?.[1] ?? "OTHER",
      stockDirection: null,
      amount,
      queryTarget: null,
      notes: normalized,
    };
  }

  // 6. Purchase Entry ("Sahyadri se 5 box Tata Salt purchase add karo")
  if (/(purchase\s+add|purchase\s+entry|kharidi|खरेदी|खरीदी|supplier\s+bill)/i.test(lower)) {
    const supMatch = normalized.match(/^([a-z\u0900-\u097f]+(?:\s+[a-z\u0900-\u097f]+)?)\s+(?:se|from)\s+(.+)$/i);
    const items = parseItemClauses(supMatch?.[2] ?? normalized);
    return {
      normalizedText: normalized,
      intent: "PURCHASE_ENTRY",
      confidence: items.length > 0 ? 0.88 : 0.6,
      items,
      paymentMode: paymentMode ?? null,
      customerQuery: null,
      supplierQuery: supMatch?.[1]?.trim() ?? null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount,
      queryTarget: null,
      notes: "Voice purchase receipt entry",
    };
  }

  // 7. Inventory Adjustment ("10 kg Toor Dal stock badhao", "2 Milk damage write off")
  if (/(stock\s+badhao|stock\s+inward|stock\s+adjust|damage\s+write|expiry\s+write|kharab|tukda|खराब|मुदत|स्टॉक\s+वाढवा|स्टॉक\s+बढ़ाओ)/i.test(lower)) {
    const dir = /(damage|kharab|खराब)/i.test(lower)
      ? "DAMAGE_WRITE_OFF"
      : /(expir|मुदत)/i.test(lower)
        ? "EXPIRY_WRITE_OFF"
        : /(kam|ghata|minus|out|कमी|कम)/i.test(lower)
          ? "ADJUSTMENT_OUT"
          : "ADJUSTMENT_IN";

    const items = parseItemClauses(
      normalized.replace(/\b(stock|badhao|inward|adjust|adjustment|damage|expiry|write\s*off)\b/gi, " "),
    );
    return {
      normalizedText: normalized,
      intent: "STOCK_ADJUSTMENT",
      confidence: items.length > 0 ? 0.9 : 0.6,
      items,
      paymentMode: null,
      customerQuery: null,
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: dir,
      amount: null,
      queryTarget: null,
      notes: normalized,
    };
  }

  // 8. POS Sales Entry / Add to Cart ("Do ten wale chips add karo", "Ek chocolate aur do biscuit cash mein")
  const saleItems = parseItemClauses(normalized);
  if (saleItems.length > 0) {
    const isDirectBill = paymentMode !== null || /\b(bill\s+banao|checkout|complete)\b/i.test(lower);
    return {
      normalizedText: normalized,
      intent: isDirectBill ? "CREATE_SALE" : "ADD_TO_CART",
      confidence: 0.9,
      items: saleItems,
      paymentMode,
      customerQuery: paymentMode === "UDHAAR" ? extractCustomerNameBeforeKeywords(normalized) : null,
      supplierQuery: null,
      expenseCategoryHint: null,
      stockDirection: null,
      amount,
      queryTarget: null,
      notes: isDirectBill ? "Voice bill sale" : "Voice cart addition",
    };
  }

  return {
    normalizedText: normalized,
    intent: "UNKNOWN",
    confidence: 0.25,
    items: [],
    paymentMode,
    customerQuery: null,
    supplierQuery: null,
    expenseCategoryHint: null,
    stockDirection: null,
    amount,
    queryTarget: null,
    notes: "Unrecognized voice command",
  };
}
