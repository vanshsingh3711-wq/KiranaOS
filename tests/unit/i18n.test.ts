import { describe, expect, it } from "vitest";
import { getMessages, translateErrorCode } from "@/i18n";
import { formatINR, formatIndianNumber, getISTDayRangeUtc } from "@/i18n/format";
import en from "@/i18n/messages/en.json";
import hi from "@/i18n/messages/hi.json";
import mr from "@/i18n/messages/mr.json";

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe("i18n formatting and dictionary parity", () => {
  it("formats INR with Indian numbering grouping", () => {
    expect(formatINR("123456.75")).toBe("₹1,23,456.75");
    expect(formatIndianNumber("1250000", 0)).toBe("12,50,000");
  });

  it("converts YYYY-MM-DD IST day boundaries accurately to UTC", () => {
    const { startUtc, endUtc } = getISTDayRangeUtc("2026-12-18");
    expect(startUtc.toISOString()).toBe("2026-12-17T18:30:00.000Z");
    expect(endUtc.toISOString()).toBe("2026-12-18T18:29:59.999Z");
  });

  it("has 100% translation key parity and non-empty strings across en, hi, and mr", () => {
    const enKeys = collectLeafKeys(en);
    const hiKeys = collectLeafKeys(hi);
    const mrKeys = collectLeafKeys(mr);
    expect(hiKeys).toEqual(enKeys);
    expect(mrKeys).toEqual(enKeys);

    const assertAllNonEmpty = (obj: Record<string, unknown>, locale: string, prefix = "") => {
      for (const [k, v] of Object.entries(obj)) {
        const path = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          assertAllNonEmpty(v as Record<string, unknown>, locale, path);
        } else {
          expect(typeof v, `${locale}.${path} must be a string`).toBe("string");
          expect(String(v).trim().length, `${locale}.${path} cannot be empty`).toBeGreaterThan(0);
        }
      }
    };

    assertAllNonEmpty(en, "en");
    assertAllNonEmpty(hi, "hi");
    assertAllNonEmpty(mr, "mr");
  });

  it("translates domain error codes in all supported locales", () => {
    expect(translateErrorCode("INSUFFICIENT_STOCK", "en")).toContain("Insufficient stock");
    expect(translateErrorCode("INSUFFICIENT_STOCK", "hi")).toContain("स्टॉक");
    expect(translateErrorCode("INSUFFICIENT_STOCK", "mr")).toContain("स्टॉक");
    expect(getMessages("mr").nav.pos).toBeTruthy();
  });
});
