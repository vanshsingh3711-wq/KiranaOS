import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/shared/api/response";
import { prisma } from "@/shared/db/prisma";
import { forbiddenError, notFoundError } from "@/shared/errors/domain-error";
import { detectBinaryMimeType, storageAdapter } from "@/shared/storage/storage";

export const dynamic = "force-dynamic";

const PUBLIC_ASSET_KEY_REGEX =
  /^tenants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/stores\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(branding|products)\/([a-z0-9][a-z0-9._-]{1,80}\.(?:png|jpg|webp))$/i;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ key: string[] }> },
) {
  try {
    const { key: segments } = await context.params;
    const rawKey = (segments ?? []).join("/");
    const match = PUBLIC_ASSET_KEY_REGEX.exec(rawKey);
    if (!match) {
      throw forbiddenError("Invalid public asset key");
    }

    const tenantId = match[1]!;
    const storeId = match[2]!;

    const store = await prisma.store.findFirst({
      where: {
        id: storeId,
        businessId: tenantId,
        isActive: true,
        business: { status: "ACTIVE" },
      },
      select: { id: true },
    });
    if (!store) {
      throw notFoundError("Store asset not found");
    }

    const buffer = await storageAdapter.getObject({ tenantId, storeId }, rawKey);
    const mimeType = detectBinaryMimeType(buffer) ?? "application/octet-stream";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (err) {
    return handleApiError(err, { route: "GET /api/public/assets/[...key]" });
  }
}
