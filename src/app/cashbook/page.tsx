import { redirect } from "next/navigation";
import { CashbookConsole } from "@/components/cashbook/cashbook-console";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import {
  getCurrentCashRegisterState,
  listCashbookEntries,
  listOwnerTransactions,
} from "@/modules/cashbook/register.service";

export const dynamic = "force-dynamic";

export default async function CashbookPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canCloseDay = hasPermission(auth.role, "cashbook:close_day");
  const canOwnerEquity = hasPermission(auth.role, "cashbook:owner_equity");
  const canViewPnl = hasPermission(auth.role, "finance:view_pnl");
  const canWriteExpense = hasPermission(auth.role, "expense:write");

  if (!canCloseDay && !canOwnerEquity && !canViewPnl && !canWriteExpense) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner
          title="Restricted Access"
          message="Missing cashbook or finance permissions."
        />
      </AppShell>
    );
  }

  const queryParams = await searchParams;
  const initialTab = queryParams.tab === "owner" ? "owner" : "ledger";

  const [registerState, cashbookResult, ownerTxs] = await Promise.all([
    getCurrentCashRegisterState(auth.storeId),
    listCashbookEntries(auth.storeId, { page: 1, pageSize: 100 }),
    listOwnerTransactions(auth.storeId, 50),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <CashbookConsole
        initialRegister={registerState}
        initialEntries={cashbookResult.items}
        initialSummary={cashbookResult.summary}
        initialOwnerTxs={ownerTxs}
        initialTab={initialTab}
        canCloseDay={canCloseDay}
        canOwnerEquity={canOwnerEquity}
        canWriteExpense={canWriteExpense}
      />
    </AppShell>
  );
}
