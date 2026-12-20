import { Prisma } from "@prisma/client";
import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import { conflictError, notFoundError } from "@/shared/errors/domain-error";
import { resolvePnlDateWindows } from "@/modules/accounting/pnl.math";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { ensureUserStoreMembership } from "@/modules/auth/entitlements";
import { hashPassword } from "@/modules/auth/password";
import type {
  CreateStaffInput,
  StaffActivityQuery,
  UpdateStaffInput,
} from "@/modules/staff/staff.schema";

export interface StaffDirectoryRow {
  id: string;
  fullName: string;
  username: string;
  phone: string | null;
  email: string | null;
  role: "OWNER" | "MANAGER" | "CASHIER" | "INVENTORY_MANAGER";
  preferredLocale: "en" | "hi" | "mr";
  maxDiscountPct: string;
  isActive: boolean;
  lastLoginAt: string | null;
  activeSessionsCount: number;
  createdAt: string;
}

export async function listStaffMembers(
  storeId: string,
  opts?: { tenantId?: string },
): Promise<StaffDirectoryRow[]> {
  const now = new Date();
  const [users, activeSessions] = await Promise.all([
    prisma.user.findMany({
      where: {
        storeId,
        ...(opts?.tenantId ? { tenantId: opts.tenantId } : {}),
      },
      select: {
        id: true,
        fullName: true,
        username: true,
        phone: true,
        email: true,
        role: true,
        preferredLocale: true,
        maxDiscountPct: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
      orderBy: [{ isActive: "desc" }, { role: "asc" }, { fullName: "asc" }],
    }),
    prisma.session.groupBy({
      by: ["userId"],
      where: {
        storeId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      _count: { _all: true },
    }),
  ]);

  const sessionMap = new Map(activeSessions.map((s) => [s.userId, s._count._all]));

  return users.map((u) => ({
    id: u.id,
    fullName: u.fullName,
    username: u.username,
    phone: u.phone,
    email: u.email,
    role: u.role,
    preferredLocale: u.preferredLocale,
    maxDiscountPct: u.maxDiscountPct.toFixed(2),
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    activeSessionsCount: sessionMap.get(u.id) ?? 0,
    createdAt: u.createdAt.toISOString(),
  }));
}

export async function createStaffMember(params: {
  storeId: string;
  tenantId?: string;
  actorUserId: string;
  input: CreateStaffInput;
  ipAddress?: string | null;
}): Promise<StaffDirectoryRow> {
  const { storeId, tenantId, actorUserId, input, ipAddress } = params;
  const passwordHash = await hashPassword(input.password);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const store = await tx.store.findUniqueOrThrow({
        where: { id: storeId },
        select: { businessId: true },
      });
      if (tenantId && store.businessId !== tenantId) {
        throw notFoundError("Store not found");
      }

      const user = await tx.user.create({
        data: {
          tenantId: store.businessId,
          storeId,
          fullName: input.fullName,
          username: input.username,
          phone: input.phone ?? null,
          email: input.email ?? null,
          passwordHash,
          role: input.role,
          preferredLocale: input.preferredLocale,
          maxDiscountPct: roundMoney(input.maxDiscountPct),
          isActive: true,
        },
        select: {
          id: true,
          fullName: true,
          username: true,
          phone: true,
          email: true,
          role: true,
          preferredLocale: true,
          maxDiscountPct: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
        },
      });

      await ensureUserStoreMembership(tx, {
        tenantId: store.businessId,
        userId: user.id,
        storeId,
        role: user.role,
        isActive: true,
      });

      await recordAuditLog(tx, {
        storeId,
        actorUserId,
        action: "STAFF_CHANGED",
        entityType: "User",
        entityId: user.id,
        beforeJson: null,
        afterJson: {
          event: "STAFF_CREATED",
          fullName: user.fullName,
          username: user.username,
          role: user.role,
          maxDiscountPct: user.maxDiscountPct.toFixed(2),
          isActive: user.isActive,
        },
        reason: `Created staff account ${user.username} (${user.role})`,
        ipAddress: ipAddress ?? null,
      });

      return user;
    });

    return {
      id: created.id,
      fullName: created.fullName,
      username: created.username,
      phone: created.phone,
      email: created.email,
      role: created.role,
      preferredLocale: created.preferredLocale,
      maxDiscountPct: created.maxDiscountPct.toFixed(2),
      isActive: created.isActive,
      lastLoginAt: created.lastLoginAt?.toISOString() ?? null,
      activeSessionsCount: 0,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw conflictError("CONFLICT", `Username "${input.username}" already exists in this store`);
    }
    throw err;
  }
}

export async function updateStaffMember(params: {
  storeId: string;
  tenantId?: string;
  staffUserId: string;
  actorUserId: string;
  input: UpdateStaffInput;
  ipAddress?: string | null;
}): Promise<StaffDirectoryRow> {
  const { storeId, tenantId, staffUserId, actorUserId, input, ipAddress } = params;
  const newPasswordHash = input.newPassword ? await hashPassword(input.newPassword) : undefined;

  return prisma.$transaction(async (tx) => {
    const existing = await tx.user.findFirst({
      where: {
        id: staffUserId,
        storeId,
        ...(tenantId ? { tenantId } : {}),
      },
    });
    if (!existing) {
      throw notFoundError("Staff member not found");
    }

    const nextIsActive = input.isActive ?? existing.isActive;
    const nextRole = input.role ?? existing.role;

    if (staffUserId === actorUserId && nextIsActive === false) {
      throw conflictError("CONFLICT", "You cannot deactivate your own active owner account");
    }

    if (existing.role === "OWNER" && (nextRole !== "OWNER" || nextIsActive === false)) {
      const otherActiveOwners = await tx.user.count({
        where: {
          tenantId: existing.tenantId,
          storeId,
          role: "OWNER",
          isActive: true,
          id: { not: existing.id },
        },
      });
      if (otherActiveOwners === 0) {
        throw conflictError("CONFLICT", "Cannot deactivate or demote the last active Store Owner");
      }
    }

    const updated = await tx.user.update({
      where: { id: existing.id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.maxDiscountPct !== undefined
          ? { maxDiscountPct: roundMoney(input.maxDiscountPct) }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.preferredLocale !== undefined
          ? { preferredLocale: input.preferredLocale }
          : {}),
        ...(newPasswordHash !== undefined ? { passwordHash: newPasswordHash } : {}),
      },
      select: {
        id: true,
        fullName: true,
        username: true,
        phone: true,
        email: true,
        role: true,
        preferredLocale: true,
        maxDiscountPct: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });

    await ensureUserStoreMembership(tx, {
      tenantId: existing.tenantId,
      userId: existing.id,
      storeId,
      role: updated.role,
      isActive: updated.isActive,
    });

    // Security rule: revoke active sessions whenever user is deactivated, password is reset, or role changes
    const shouldRevokeSessions =
      nextIsActive === false ||
      newPasswordHash !== undefined ||
      (input.role !== undefined && input.role !== existing.role);

    let revokedSessionsCount = 0;
    if (shouldRevokeSessions) {
      const revokeRes = await tx.session.updateMany({
        where: { tenantId: existing.tenantId, storeId, userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      revokedSessionsCount = revokeRes.count;
    }

    await recordAuditLog(tx, {
      storeId,
      actorUserId,
      action: "STAFF_CHANGED",
      entityType: "User",
      entityId: existing.id,
      beforeJson: {
        fullName: existing.fullName,
        role: existing.role,
        maxDiscountPct: existing.maxDiscountPct.toFixed(2),
        isActive: existing.isActive,
      },
      afterJson: {
        fullName: updated.fullName,
        role: updated.role,
        maxDiscountPct: updated.maxDiscountPct.toFixed(2),
        isActive: updated.isActive,
        passwordReset: Boolean(newPasswordHash),
        revokedSessionsCount,
      },
      reason: input.reason ?? (nextIsActive ? "Staff profile updated" : "Staff deactivated"),
      ipAddress: ipAddress ?? null,
    });

    const activeSessionsCount = shouldRevokeSessions
      ? 0
      : await tx.session.count({
          where: { storeId, userId: existing.id, revokedAt: null, expiresAt: { gt: new Date() } },
        });

    return {
      id: updated.id,
      fullName: updated.fullName,
      username: updated.username,
      phone: updated.phone,
      email: updated.email,
      role: updated.role,
      preferredLocale: updated.preferredLocale,
      maxDiscountPct: updated.maxDiscountPct.toFixed(2),
      isActive: updated.isActive,
      lastLoginAt: updated.lastLoginAt?.toISOString() ?? null,
      activeSessionsCount,
      createdAt: updated.createdAt.toISOString(),
    };
  });
}

export async function getStaffActivitySummary(storeId: string, query?: Partial<StaffActivityQuery>) {
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId },
    select: { timezone: true },
  });

  const windows = resolvePnlDateWindows({
    preset: query?.from && query?.to ? "custom" : "this_month",
    fromDate: query?.from,
    toDate: query?.to,
    timeZone: store.timezone,
  });
  const { startUtc, endUtc, fromDate, toDate } = windows.current;

  const [users, completedSalesAgg, cancelledSalesAgg, returnsAgg, expensesAgg, loginHistories] =
    await Promise.all([
      prisma.user.findMany({
        where: { storeId },
        select: { id: true, fullName: true, username: true, role: true, isActive: true, lastLoginAt: true },
        orderBy: [{ fullName: "asc" }],
      }),
      prisma.sale.groupBy({
        by: ["cashierUserId"],
        where: {
          storeId,
          status: { in: ["COMPLETED", "PARTIALLY_RETURNED", "RETURNED"] },
          saleDate: { gte: startUtc, lte: endUtc },
        },
        _count: { _all: true },
        _sum: { grandTotal: true },
      }),
      prisma.sale.groupBy({
        by: ["voidedByUserId"],
        where: {
          storeId,
          status: "CANCELLED",
          voidedByUserId: { not: null },
          voidedAt: { gte: startUtc, lte: endUtc },
        },
        _count: { _all: true },
      }),
      prisma.salesReturn.groupBy({
        by: ["processedByUserId"],
        where: { storeId, returnDate: { gte: startUtc, lte: endUtc } },
        _count: { _all: true },
        _sum: { totalRefundAmount: true },
      }),
      prisma.expense.groupBy({
        by: ["createdByUserId"],
        where: { storeId, status: "POSTED", expenseDate: { gte: startUtc, lte: endUtc } },
        _count: { _all: true },
        _sum: { amount: true },
      }),
      prisma.loginHistory.findMany({
        where: { storeId },
        include: { user: { select: { fullName: true, role: true } } },
        orderBy: [{ createdAt: "desc" }],
        take: 50,
      }),
    ]);

  const salesMap = new Map(
    completedSalesAgg.map((s) => [
      s.cashierUserId,
      {
        count: s._count._all,
        total: formatFixedMoney(roundMoney(toDecimal(s._sum.grandTotal ?? 0))),
      },
    ]),
  );
  const voidMap = new Map(
    cancelledSalesAgg
      .filter((v) => v.voidedByUserId !== null)
      .map((v) => [v.voidedByUserId!, v._count._all]),
  );
  const returnMap = new Map(
    returnsAgg.map((r) => [
      r.processedByUserId,
      {
        count: r._count._all,
        total: formatFixedMoney(roundMoney(toDecimal(r._sum.totalRefundAmount ?? 0))),
      },
    ]),
  );
  const expenseMap = new Map(
    expensesAgg.map((e) => [
      e.createdByUserId,
      {
        count: e._count._all,
        total: formatFixedMoney(roundMoney(toDecimal(e._sum.amount ?? 0))),
      },
    ]),
  );

  return {
    period: { fromDate, toDate },
    staffMetrics: users.map((u) => ({
      userId: u.id,
      fullName: u.fullName,
      username: u.username,
      role: u.role,
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      salesCount: salesMap.get(u.id)?.count ?? 0,
      salesTotal: salesMap.get(u.id)?.total ?? "0.00",
      voidCount: voidMap.get(u.id) ?? 0,
      returnsCount: returnMap.get(u.id)?.count ?? 0,
      returnsTotal: returnMap.get(u.id)?.total ?? "0.00",
      expensesCount: expenseMap.get(u.id)?.count ?? 0,
      expensesTotal: expenseMap.get(u.id)?.total ?? "0.00",
    })),
    loginHistory: loginHistories.map((lh) => ({
      id: lh.id,
      usernameAttempted: lh.usernameAttempted,
      userFullName: lh.user?.fullName ?? null,
      userRole: lh.user?.role ?? null,
      success: lh.success,
      failureReason: lh.failureReason,
      ipAddress: lh.ipAddress,
      userAgent: lh.userAgent,
      createdAt: lh.createdAt.toISOString(),
    })),
  };
}
