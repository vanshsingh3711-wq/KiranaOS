import type { AuditAction, Prisma } from "@prisma/client";
import type { DbTransactionClient } from "@/shared/db/prisma";

export interface RecordAuditParams {
  storeId: string;
  actorUserId: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}

export async function recordAuditLog(
  tx: DbTransactionClient,
  params: RecordAuditParams,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      storeId: params.storeId,
      actorUserId: params.actorUserId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      beforeJson:
        params.beforeJson === undefined ? undefined : (params.beforeJson as Prisma.InputJsonValue),
      afterJson:
        params.afterJson === undefined ? undefined : (params.afterJson as Prisma.InputJsonValue),
      reason: params.reason ?? null,
      ipAddress: params.ipAddress ?? null,
    },
  });
}
