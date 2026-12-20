import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("TASK-001 tooling baseline smoke test", () => {
  it("merges Tailwind class names deterministically", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
  });

  it("supports decimal-safe arithmetic via decimal.js", () => {
    const a = new Decimal("0.1");
    const b = new Decimal("0.2");
    expect(a.plus(b).toFixed(2)).toBe("0.30");
  });
});
