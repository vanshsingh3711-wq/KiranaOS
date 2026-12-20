import { redirect } from "next/navigation";
import { ExpensesConsole } from "@/components/expenses/expenses-console";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorBanner } from "@/components/shared/error-banner";
import { hasPermission } from "@/modules/auth/permissions";
import { getBootstrapStatus } from "@/modules/auth/service";
import { getServerAuthContext } from "@/modules/auth/session";
import { getCurrentCashRegisterState } from "@/modules/cashbook/register.service";
import { listExpenseCategories, listExpenses } from "@/modules/expenses/expense.service";

export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const status = await getBootstrapStatus();
  if (status.needsInitialSetup) {
    redirect("/setup");
  }

  const auth = await getServerAuthContext();
  if (!auth) {
    redirect("/login");
  }

  const canWriteExpense = hasPermission(auth.role, "expense:write");
  const canViewPnl = hasPermission(auth.role, "finance:view_pnl");
  const canManageSettings = hasPermission(auth.role, "store:settings");

  if (!canWriteExpense && !canViewPnl) {
    return (
      <AppShell
        appName={auth.store.name}
        user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
      >
        <ErrorBanner
          title="Restricted Access"
          message="Missing expense:write or finance:view_pnl permission."
        />
      </AppShell>
    );
  }

  const [expensesResult, categories, registerState] = await Promise.all([
    listExpenses(auth.storeId, { status: "all", page: 1, pageSize: 100 }),
    listExpenseCategories(auth.storeId),
    getCurrentCashRegisterState(auth.storeId),
  ]);

  return (
    <AppShell
      appName={auth.store.name}
      user={{ fullName: auth.fullName, role: auth.role, permissions: auth.permissions }}
    >
      <ExpensesConsole
        initialExpenses={expensesResult.items}
        initialSummary={expensesResult.summary}
        initialCategories={categories}
        todayIso={registerState.todayIso}
        isRegisterOpen={registerState.isOpen}
        canWriteExpense={canWriteExpense}
        canManageSettings={canManageSettings}
      />
    </AppShell>
  );
}
