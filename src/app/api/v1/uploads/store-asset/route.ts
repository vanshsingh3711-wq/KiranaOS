import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/modules/auth/session";
import { assertSameOrigin } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { validationError } from "@/shared/errors/domain-error";
import { MAX_STORAGE_OBJECT_BYTES, storageAdapter } from "@/shared/storage/storage";

export const dynamic = "force-dynamic";

const assetCategorySchema = z.enum(["branding", "products"]).default("branding");

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAnyPermission(["store:settings", "product:write"], request);
    const formData = await request.formData();

    const rawFile = formData.get("file");
    if (!rawFile || !(rawFile instanceof Blob)) {
      throw validationError("Multipart image file field 'file' is required");
    }

    if (rawFile.size <= 0) {
      throw validationError("Uploaded file is empty");
    }
    if (rawFile.size > MAX_STORAGE_OBJECT_BYTES) {
      throw validationError("Uploaded image exceeds maximum allowed size of 2 MB");
    }

    const rawCategory = formData.get("category");
    const category = assetCategorySchema.parse(
      typeof rawCategory === "string" && rawCategory.trim() ? rawCategory.trim() : "branding",
    );

    const arrayBuffer = await rawFile.arrayBuffer();
    const data = Buffer.from(arrayBuffer);

    const stored = await storageAdapter.putObject({
      tenantId: auth.tenantId,
      storeId: auth.storeId,
      category,
      data,
      declaredMimeType: rawFile.type || undefined,
      allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
    });

    return apiSuccess(
      {
        url: `/api/public/assets/${stored.key}`,
        storageKey: stored.key,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/uploads/store-asset" });
  }
}
