import { describe, expect, it } from "vitest";
import { createStaffSchema, updateStaffSchema } from "@/modules/staff/staff.schema";

describe("Phase 10 staff validation schemas", () => {
  it("normalizes usernames and validates discount bounds on staff creation", () => {
    const parsed = createStaffSchema.parse({
      fullName: "Kiran Pawar",
      username: "  Kiran.Cashier ",
      password: "StrongPassword1",
      role: "CASHIER",
      maxDiscountPct: "10",
    });

    expect(parsed.username).toBe("kiran.cashier");
    expect(parsed.maxDiscountPct).toBe(10);
    expect(parsed.preferredLocale).toBe("en");

    expect(() =>
      createStaffSchema.parse({
        fullName: "Bad Discount",
        username: "baduser",
        password: "StrongPassword1",
        role: "CASHIER",
        maxDiscountPct: 120,
      }),
    ).toThrow();

    expect(() =>
      createStaffSchema.parse({
        fullName: "Short Pass",
        username: "shortpass",
        password: "123",
        role: "CASHIER",
      }),
    ).toThrow();
  });

  it("requires at least one mutable field on staff update", () => {
    expect(() => updateStaffSchema.parse({})).toThrow(/at least one field/i);
    const upd = updateStaffSchema.parse({ isActive: false, reason: "Left employment" });
    expect(upd.isActive).toBe(false);
  });
});
