import type { UserRole } from "@prisma/client";
import { forbiddenError } from "@/shared/errors/domain-error";

export const PERMISSIONS = [
  "pos:sell",
  "pos:discount_override",
  "pos:void_sale",
  "pos:sales_return",
  "product:read",
  "product:view_cost",
  "product:write",
  "inventory:adjust",
  "inventory:approve_count",
  "purchase:write",
  "customer:read_write",
  "customer:credit_override",
  "supplier:read_write",
  "supplier:pay",
  "expense:write",
  "cashbook:owner_equity",
  "cashbook:close_day",
  "finance:view_pnl",
  "staff:manage",
  "audit:view",
  "store:settings",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSION_MAP: Record<UserRole, ReadonlySet<Permission>> = {
  OWNER: new Set<Permission>(PERMISSIONS),
  MANAGER: new Set<Permission>([
    "pos:sell",
    "pos:discount_override",
    "pos:void_sale",
    "pos:sales_return",
    "product:read",
    "product:view_cost",
    "product:write",
    "inventory:adjust",
    "inventory:approve_count",
    "purchase:write",
    "customer:read_write",
    "customer:credit_override",
    "supplier:read_write",
    "supplier:pay",
    "expense:write",
    "cashbook:close_day",
    "finance:view_pnl",
    "audit:view",
  ]),
  CASHIER: new Set<Permission>([
    "pos:sell",
    "pos:discount_override",
    "product:read",
    "customer:read_write",
  ]),
  INVENTORY_MANAGER: new Set<Permission>([
    "product:read",
    "product:view_cost",
    "product:write",
    "inventory:adjust",
    "purchase:write",
    "supplier:read_write",
  ]),
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSION_MAP[role].has(permission);
}

export function getPermissionsForRole(role: UserRole): Permission[] {
  return Array.from(ROLE_PERMISSION_MAP[role]);
}

export function assertPermission(role: UserRole, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw forbiddenError(`Role ${role} lacks required permission: ${permission}`);
  }
}
