import { describe, expect, it, vi } from "vitest";

const queryRawMock = vi.fn();

vi.mock("@/shared/db/prisma", () => ({
  prisma: {
    $queryRaw: queryRawMock,
  },
}));

describe("GET /api/health", () => {
  it("returns 200 when database query succeeds", async () => {
    queryRawMock.mockResolvedValueOnce([{ "?column?": 1 }]);
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      data: { status: "ok", db: "connected" },
    });
  });

  it("returns 503 when database is unreachable", async () => {
    queryRawMock.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Database connection unavailable",
      },
    });
  });
});
