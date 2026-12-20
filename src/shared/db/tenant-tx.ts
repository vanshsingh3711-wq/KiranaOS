import { prisma, type DbTransactionClient } from "@/shared/db/prisma";

export interface TenantDbScope {
  tenantId: string;
  storeId?: string | null;
}

/**
 * Executes a Prisma transaction under the non-superuser PostgreSQL `kirana_app` role
 * with fail-closed session settings (`app.current_tenant_id` / `app.current_store_id`),
 * enforcing database-level Row-Level Security across all tenant-owned tables.
 */
export async function withTenantTx<T>(
  scope: TenantDbScope,
  fn: (tx: DbTransactionClient) => Promise<T>,
): Promise<T> {
  if (!scope.tenantId) {
    throw new Error("withTenantTx requires a valid tenantId");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE kirana_app`;
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${scope.tenantId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_store_id', ${scope.storeId ?? ""}, true)`;
    await tx.$executeRaw`SELECT set_config('app.public_store_id', '', true)`;
    return fn(tx);
  });
}

/**
 * Executes a read-only or storefront-scoped transaction under `kirana_app`
 * allowing only public catalog reads for the explicitly verified `storeId`.
 */
export async function withPublicStoreTx<T>(
  storeId: string,
  fn: (tx: DbTransactionClient) => Promise<T>,
): Promise<T> {
  if (!storeId) {
    throw new Error("withPublicStoreTx requires a valid storeId");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE kirana_app`;
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.current_store_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.public_store_id', ${storeId}, true)`;
    return fn(tx);
  });
}

/**
 * Executes a transaction under `kirana_app` with NO tenant/store context set.
 * Used to verify fail-closed Row-Level Security behavior.
 */
export async function withUnscopedAppRoleTx<T>(
  fn: (tx: DbTransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE kirana_app`;
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.current_store_id', '', true)`;
    await tx.$executeRaw`SELECT set_config('app.public_store_id', '', true)`;
    return fn(tx);
  });
}
