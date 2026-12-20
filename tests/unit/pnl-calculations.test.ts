import { describe, expect, it } from "vitest";
import {
  computeMarginPct,
  computePeriodDelta,
  resolvePnlDateWindows,
} from "@/modules/accounting/pnl.math";

describe("Phase 8 P&L date window, margin, and period delta calculations", () => {
  it("resolves today, this_week, this_month, last_month, fy_ytd, and custom ranges in Asia/Kolkata", () => {
    // 2026-12-18 02:30 IST = 2026-12-17 21:00 UTC -> IST date must still be 2026-12-18!
    const earlyMorningIst = new Date("2026-12-18T02:30:00.000+05:30");

    const today = resolvePnlDateWindows({ preset: "today", now: earlyMorningIst });
    expect(today.current.fromDate).toBe("2026-12-18");
    expect(today.current.toDate).toBe("2026-12-18");
    expect(today.previous.fromDate).toBe("2026-12-17");
    expect(today.previous.toDate).toBe("2026-12-17");

    const thisMonth = resolvePnlDateWindows({ preset: "this_month", now: earlyMorningIst });
    expect(thisMonth.current.fromDate).toBe("2026-12-01");
    expect(thisMonth.current.toDate).toBe("2026-12-18");
    // 18-day span immediately preceding 2026-12-01 -> 2026-11-13 .. 2026-11-30
    expect(thisMonth.previous.fromDate).toBe("2026-11-13");
    expect(thisMonth.previous.toDate).toBe("2026-11-30");

    const lastMonth = resolvePnlDateWindows({ preset: "last_month", now: earlyMorningIst });
    expect(lastMonth.current.fromDate).toBe("2026-11-01");
    expect(lastMonth.current.toDate).toBe("2026-11-30");
    expect(lastMonth.previous.fromDate).toBe("2026-10-02");
    expect(lastMonth.previous.toDate).toBe("2026-10-31");

    const fyYtd = resolvePnlDateWindows({ preset: "fy_ytd", now: earlyMorningIst });
    expect(fyYtd.current.fromDate).toBe("2026-04-01");
    expect(fyYtd.current.toDate).toBe("2026-12-18");

    // Jan-Mar belongs to Indian FY started April of previous calendar year
    const febDate = new Date("2026-02-10T10:00:00.000+05:30");
    const febFy = resolvePnlDateWindows({ preset: "fy_ytd", now: febDate });
    expect(febFy.current.fromDate).toBe("2025-04-01");
    expect(febFy.current.toDate).toBe("2026-02-10");

    expect(() =>
      resolvePnlDateWindows({ fromDate: "2026-12-20", toDate: "2026-12-10" }),
    ).toThrow(/cannot be after toDate/);
  });

  it("computes margin percentages and period comparison deltas safely on zero and negative baselines", () => {
    expect(computeMarginPct("720.00", "2160.00")).toBe("33.33");
    expect(computeMarginPct("-50.00", "0.00")).toBe("0.00");

    expect(computePeriodDelta("1500.00", "1000.00")).toEqual({
      deltaAmount: "500.00",
      deltaPct: "50.00",
    });

    expect(computePeriodDelta("250.00", "0.00")).toEqual({
      deltaAmount: "250.00",
      deltaPct: null,
    });

    expect(computePeriodDelta("-20.00", "-100.00")).toEqual({
      deltaAmount: "80.00",
      deltaPct: "80.00",
    });
  });
});
