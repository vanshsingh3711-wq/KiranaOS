import { NextResponse } from "next/server";
import { prisma } from "@/shared/db/prisma";
import { logger } from "@/shared/logging/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        ok: true,
        data: {
          status: "ok",
          db: "connected",
        },
      },
      { status: 200 },
    );
  } catch (err) {
    logger.error({ err }, "Database health check failed");
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Database connection unavailable",
        },
      },
      { status: 503 },
    );
  }
}
