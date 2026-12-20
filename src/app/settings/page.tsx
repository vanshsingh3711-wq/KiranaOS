import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { StoreSettingsForm } from "@/components/store/store-settings-form";
import { StorefrontSettingsForm } from "@/components/store/storefront-settings-form";
import { WhatsAppOutboxCard } from "@/components/store/whatsapp-outbox-card";
import { FEATURE_KEYS, hasEntitlement } from "@/modules/auth/entitlements";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getStoreProfile } from "@/modules/store/service";
import { getStorefrontSettings } from "@/modules/store/storefront-settings.service";
import { getWhatsAppConfigStatus, listWhatsAppOutbox } from "@/modules/whatsapp/whatsapp.service";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canManageStore = hasPermission(auth.role, "store:settings");
  const hasOnlineStore = hasEntitlement(auth, FEATURE_KEYS.ONLINE_STORE);

  const [store, outboxEntries, storefrontSettings] = canManageStore
    ? await Promise.all([
        getStoreProfile(auth.storeId),
        listWhatsAppOutbox(auth.storeId, { limit: 15 }),
        hasOnlineStore
          ? getStorefrontSettings({ tenantId: auth.tenantId, storeId: auth.storeId })
          : Promise.resolve(null),
      ])
    : [null, [], null];
  const whatsappConfig = getWhatsAppConfigStatus();

  return (
    <AppShell
      appName={auth.store.name}
      user={{
        fullName: auth.fullName,
        role: auth.role,
        permissions: auth.permissions,
      }}
    >
      {canManageStore && store ? (
        <div className="mx-auto max-w-4xl space-y-6">
          <StoreSettingsForm initialStore={store} whatsappConfig={whatsappConfig} />
          <StorefrontSettingsForm
            hasOnlineStoreEntitlement={hasOnlineStore}
            planCode={auth.tenant.planCode}
            storeSlug={auth.store.slug}
            initialSettings={storefrontSettings}
          />
          <WhatsAppOutboxCard initialEntries={outboxEntries} configStatus={whatsappConfig} />
        </div>
      ) : (
        <div className="mx-auto max-w-2xl">
          <ErrorBanner
            title="Restricted Access"
            message="Only the Store Owner can modify store profile and accounting configuration."
          />
        </div>
      )}
    </AppShell>
  );
}
