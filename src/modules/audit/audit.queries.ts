import { AuditAction, type Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/shared/db/prisma";

export const auditLogsQuerySchema = z.object({
  entityType: z.string().trim().optional(),
  action: z.nativeEnum(AuditAction).optional(),
  actorUserId: z.string().uuid().optional(),
  from: z.string().trim().optional(),
  to: z.string().trim().optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export type AuditLogsQueryInput = z.infer<typeof auditLogsQuerySchema>;

export async function listAuditLogs(storeId: string, rawQuery?: Partial<AuditLogsQueryInput>) {
  const query = auditLogsQuerySchema.parse(rawQuery ?? {});

  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from)) {
    dateFilter.gte = new Date(`${query.from}T00:00:00.000+05:30`);
  }
  if (query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to)) {
    dateFilter.lte = new Date(`${query.to}T23:59:59.999+05:30`);
  }

  const where: Prisma.AuditLogWhereInput = {
    storeId,
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
    ...(dateFilter.gte || dateFilter.lte ? { createdAt: dateFilter } : {}),
    ...(query.search
      ? {
          OR: [
            { entityId: { contains: query.search, mode: "insensitive" } },
            { reason: { contains: query.search, mode: "insensitive" } },
            { entityType: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.pageSize;

  const [total, rows, actors, distinctEntityTypes] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: {
        actor: { select: { id: true, fullName: true, username: true, role: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      skip,
      take: query.pageSize,
    }),
    prisma.user.findMany({
      where: { storeId },
      select: { id: true, fullName: true, role: true },
      orderBy: [{ fullName: "asc" }],
    }),
    prisma.auditLog.findMany({
      where: { storeId },
      distinct: ["entityType"],
      select: { entityType: true },
      orderBy: [{ entityType: "asc" }],
    }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      beforeJson: r.beforeJson,
      afterJson: r.afterJson,
      reason: r.reason,
      ipAddress: r.ipAddress,
      createdAt: r.createdAt.toISOString(),
      actor: r.actor,
    })),
    filters: {
      actors,
      entityTypes: distinctEntityTypes.map((e) => e.entityType),
      actions: Object.values(AuditAction),
    },
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}
