import { describe, expect, it } from "vitest";
import {
  buildCustomerUdhaarReminderText,
  computeFifoCustomerAgeing,
  escapeCsvCell,
} from "@/modules/customers/ageing";

describe("Phase 6 Customer Udhaar FIFO Ageing, CSV Safety & Reminder Builder", () => {
  it("consumes repayments FIFO from oldest bills and classifies remaining balances into exact ageing buckets", () => {
    const now = new Date("2026-12-18T10:00:00.000+05:30");

    const res = computeFifoCustomerAgeing({
      currentBalance: "1100.00",
      totalCredits: "500.00",
      defaultPaymentTermsDays: 15,
      now,
      debitItemsChronological: [
        // Bill 1: ₹400 due 70 days ago -> fully settled by ₹500 credits (100 left)
        {
          id: "d1",
          amount: "400.00",
          entryDate: new Date("2026-09-25T10:00:00Z"),
          dueDate: new Date("2026-10-09T00:00:00Z"),
        },
        // Bill 2: ₹300 due 40 days ago -> ₹100 settled -> ₹200 unpaid in 31-60 bucket
        {
          id: "d2",
          amount: "300.00",
          entryDate: new Date("2026-10-25T10:00:00Z"),
          dueDate: new Date("2026-11-08T00:00:00Z"),
        },
        // Bill 3: ₹500 due 12 days ago -> ₹500 unpaid in 8-30 bucket
        {
          id: "d3",
          amount: "500.00",
          entryDate: new Date("2026-11-20T10:00:00Z"),
          dueDate: new Date("2026-12-06T00:00:00Z"),
        },
        // Bill 4: ₹400 due 5 days in the future -> ₹400 notYetDue
        {
          id: "d4",
          amount: "400.00",
          entryDate: new Date("2026-12-08T10:00:00Z"),
          dueDate: new Date("2026-12-23T00:00:00Z"),
        },
      ],
    });

    expect(res.bucketOver60).toBe("0.00");
    expect(res.bucket31to60).toBe("200.00");
    expect(res.bucket8to30).toBe("500.00");
    expect(res.bucket0to7).toBe("0.00");
    expect(res.notYetDue).toBe("400.00");
    expect(res.overdueTotal).toBe("700.00");
    expect(res.isOverdue).toBe(true);
    expect(res.oldestDueDate).toBe("2026-11-08");
  });

  it("neutralizes spreadsheet formula prefixes in CSV export and builds WhatsApp reminder", () => {
    expect(escapeCsvCell("=CMD('calc')")).toBe(`"'=CMD('calc')"`);
    expect(escapeCsvCell("+91-98200")).toBe(`"'+91-98200"`);
    expect(escapeCsvCell('Quote "test"')).toBe(`"Quote ""test"""`);

    const msg = buildCustomerUdhaarReminderText({
      storeName: "Ganesh Kirana",
      customerName: "Ramesh",
      balanceAmount: "1500.00",
      overdueAmount: "700.00",
    });
    expect(msg).toContain("Ganesh Kirana");
    expect(msg).toContain("₹1500.00");
    expect(msg).toContain("₹700.00");
  });
});
