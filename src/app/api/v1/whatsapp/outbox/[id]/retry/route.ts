import { NextRequest } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/modules/auth/permissions";
import { requireAuth } from "@/modules/auth/session";
import { retryWhatsAppOutboxEntry } from "@/modules/whatsapp/whatsapp.service";
import { assertSameOrigin, getClientMeta } from "@/shared/api/csrf";
import { apiSuccess, handleApiError } from "@/shared/api/response";
import { prisma } from "@/shared/db/prisma";
import { forbiddenError, notFoundError } from "@/shared/errors/domain-error";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid("Invalid outbox entry ID");

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const outboxId = idSchema.parse(id);

    const existing = await prisma.whatsAppOutbox.findFirst({
      where: { id: outboxId, storeId: auth.storeId },
      select: { messageType: true },
    });
    if (!existing) {
      throw notFoundError("WhatsApp outbox entry not found");
    }

    const requiredPermission =
      existing.messageType === "UDHAAR_REMINDER" ||
      existing.messageType === "PAYMENT_RECEIPT" ||
      existing.messageType === "PASSBOOK_LINK"
        ? "customer:read_write"
        : "pos:sell";

    if (!hasPermission(auth.role, requiredPermission)) {
      throw forbiddenError("You do not have permission to retry this WhatsApp message");
    }

    const { ipAddress } = getClientMeta(request);
    const updated = await retryWhatsAppOutboxEntry({
      storeId: auth.storeId,
      outboxId,
      actorUserId: auth.userId,
      ipAddress,
    });

    return apiSuccess(updated);
  } catch (err) {
    return handleApiError(err, { route: "POST /api/v1/whatsapp/outbox/[id]/retry" });
  }
}
