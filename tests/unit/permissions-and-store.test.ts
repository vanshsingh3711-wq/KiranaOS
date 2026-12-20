import { describe, expect, it } from "vitest";
import { assertPermission, getPermissionsForRole, hasPermission } from "@/modules/auth/permissions";
import { updateStoreSchema } from "@/modules/store/schema";
import { getIndianFiscalYear } from "@/modules/store/sequence";

describe("Phase 1 RBAC permissions, fiscal year, and store schema", () => {
  it("enforces role permissions accurately", () => {
    expect(getPermissionsForRole("OWNER")).toHaveLength(21);

    expect(hasPermission("CASHIER", "pos:sell")).toBe(true);
    expect(hasPermission("CASHIER", "product:view_cost")).toBe(false);
    expect(hasPermission("CASHIER", "pos:void_sale")).toBe(false);
    expect(hasPermission("CASHIER", "store:settings")).toBe(false);

    expect(hasPermission("MANAGER", "pos:void_sale")).toBe(true);
    expect(hasPermission("MANAGER", "store:settings")).toBe(false);
    expect(hasPermission("MANAGER", "staff:manage")).toBe(false);

    expect(hasPermission("INVENTORY_MANAGER", "purchase:write")).toBe(true);
    expect(hasPermission("INVENTORY_MANAGER", "pos:sell")).toBe(false);

    expect(() => assertPermission("CASHIER", "store:settings")).toThrowError(/FORBIDDEN|lacks/i);
  });

  it("derives Indian fiscal year boundaries in Asia/Kolkata timezone", () => {
    // 2026-03-31 23:30 IST -> FY25-26
    expect(getIndianFiscalYear(new Date("2026-03-31T18:00:00.000Z"))).toBe("FY25-26");
    // 2026-04-01 00:05 IST -> FY26-27
    expect(getIndianFiscalYear(new Date("2026-03-31T18:35:00.000Z"))).toBe("FY26-27");
    // 2026-12-18 IST -> FY26-27
    expect(getIndianFiscalYear(new Date("2026-12-18T00:00:00.000+05:30"))).toBe("FY26-27");
  });

  it("validates GSTIN and store update schema", () => {
    const valid = updateStoreSchema.safeParse({
      name: "Ganesh Kirana",
      gstRegistrationType: "REGULAR",
      gstin: "27abcde1234f1z5",
      defaultLocale: "mr",
      allowNegativeStock: false,
      expiryAlertDays: 30,
      defaultMinStock: 5,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.gstin).toBe("27ABCDE1234F1Z5");
    }

    const invalid = updateStoreSchema.safeParse({
      name: "Ganesh Kirana",
      gstRegistrationType: "REGULAR",
      gstin: "BADGSTIN",
      defaultLocale: "en",
      allowNegativeStock: false,
      expiryAlertDays: 30,
      defaultMinStock: 5,
    });
    expect(invalid.success).toBe(false);
  });
});
