import { randomUUID } from "node:crypto";
import type { SequenceDocType } from "@prisma/client";
import { DEFAULT_TIMEZONE } from "@/i18n/types";
import type { DbTransactionClient } from "@/shared/db/prisma";

const DOC_PREFIX_MAP: Record<SequenceDocType, string> = {
  SALE_INV: "INV",
  PURCHASE: "PUR",
  SALE_RET: "RET",
  PUR_RET: "PR",
  PO: "PO",
  EXPENSE: "EXP",
  PAYMENT_IN: "RCPT",
  PAYMENT_OUT: "PAY",
  STOCK_COUNT: "CNT",
  JOURNAL: "JRN",
  TRANSFER: "TRN",
  ONLINE_ORDER: "ONL",
};

/**
 * Returns the Indian fiscal year label (Apr 1 - Mar 31) in store timezone, e.g. "FY26-27".
 */
export function getIndianFiscalYear(
  date: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);

  const yearPart = parts.find((p) => p.type === "year")?.value;
  const monthPart = parts.find((p) => p.type === "month")?.value;
  if (!yearPart || !monthPart) {
    throw new Error("Unable to derive Indian fiscal year from date");
  }

  const calYear = Number(yearPart);
  const calMonth = Number(monthPart);
  const startYear = calMonth >= 4 ? calYear : calYear - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, "0");
  const startYearShort = String(startYear % 100).padStart(2, "0");

  return `FY${startYearShort}-${endYearShort}`;
}

export async function nextDocumentNumber(
  tx: DbTransactionClient,
  storeId: string,
  docType: SequenceDocType,
  date: Date = new Date(),
): Promise<string> {
  const fiscalYear = getIndianFiscalYear(date);
  const prefix = DOC_PREFIX_MAP[docType];
  const id = randomUUID();

  const rows = await tx.$queryRaw<Array<{ lastNumber: number }>>`
    INSERT INTO "SequenceCounter" ("id", "storeId", "docType", "fiscalYear", "prefix", "lastNumber")
    VALUES (${id}::uuid, ${storeId}::uuid, ${docType}::"SequenceDocType", ${fiscalYear}, ${prefix}, 1)
    ON CONFLICT ("storeId", "docType", "fiscalYear")
    DO UPDATE SET "lastNumber" = "SequenceCounter"."lastNumber" + 1
    RETURNING "lastNumber"
  `;

  const nextNum = rows[0]?.lastNumber;
  if (!nextNum) {
    throw new Error(`Failed to increment sequence counter for ${docType}`);
  }

  return `${prefix}-${fiscalYear}-${String(nextNum).padStart(6, "0")}`;
}
