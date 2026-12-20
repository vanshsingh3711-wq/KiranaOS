import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { CategoriesManager } from "@/components/catalog/categories-manager";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { listCategories } from "@/modules/catalog/category.service";

export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canRead = hasPermission(auth.role, "product:read");
  const canWrite = hasPermission(auth.role, "product:write");
  const categories = canRead ? await listCategories(auth.storeId, true) : [];

  return (
    <AppShell
      appName={auth.store.name}
      user={{
        fullName: auth.fullName,
        role: auth.role,
        permissions: auth.permissions,
      }}
    >
      {canRead ? (
        <CategoriesManager initialCategories={categories} canWrite={canWrite} />
      ) : (
        <ErrorBanner title="Restricted Access" message="Missing product:read permission." />
      )}
    </AppShell>
  );
}
