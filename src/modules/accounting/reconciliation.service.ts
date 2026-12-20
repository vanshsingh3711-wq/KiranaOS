import { prisma } from "@/shared/db/prisma";
import { formatFixedMoney, roundMoney, toDecimal } from "@/shared/decimal/money";
import { verifyCashbookIntegrity } from "@/modules/cashbook/register.service";
import { verifyCustomerReceivableIntegrity } from "@/modules/customers/customer.service";
import { verifyInventoryIntegrity } from "@/modules/inventory/inventory.queries";
import { verifySupplierPayableIntegrity } from "@/modules/purchases/purchase.service";

export interface IntegrityCheckItem {
  key:
    | "trialBalanceZero"
    | "stockQtyMatchesMovements"
    | "batchesMatchTrackedStock"
    | "inventoryAssetMatchesGl1300"
    | "customerReceivablesMatchGl1200"
    | "supplierPayablesMatchGl2000"
    | "cashbookMatchesGl1000";
  label: string;
  passed: boolean;
  expectedValue: string;
  actualValue: string;
  details: string | null;
}

export interface StoreIntegrityReport {
  ok: boolean;
  checkedAt: string;
  passedCount: number;
  totalChecks: 7;
  checks: IntegrityCheckItem[];
  controlBalances: {
    cashInHand1000: string;
    bankUpi1010: string;
    customerReceivables1200: string;
    inventoryAsset1300: string;
    gstInputCredit1400: string;
    supplierPayables2000: string;
    gstOutputPayable2100: string;
    ownerCapital3000: string;
    ownerDrawings3100: string;
  };
}

/**
 * Authoritative 7-point System Financial & Sub-Ledger Reconciliation Check:
 * 1. GL Trial Balance = 0 (Total Debits == Total Credits)
 * 2. Stock Balances == SUM(StockMovement Ledger)
 * 3. Batch-tracked Balances == SUM(InventoryBatch.remainingQty)
 * 4. Inventory Asset Value == GL Account 1300
 * 5. Customer Udhaar Receivables == GL Account 1200
 * 6. Supplier Payables == GL Account 2000
 * 7. Physical Cashbook Net == GL Account 1000
 */
export async function verifyIntegrity(storeId: string): Promise<StoreIntegrityReport> {
  // Run checks sequentially to stay well within small PostgreSQL / prisma-dev connection pools
  const inv = await verifyInventoryIntegrity(prisma, storeId);
  const ar = await verifyCustomerReceivableIntegrity(storeId);
  const ap = await verifySupplierPayableIntegrity(storeId);
  const cash = await verifyCashbookIntegrity(storeId);
  const [accounts, lineAggs] = await Promise.all([
    prisma.account.findMany({
      where: { storeId },
      select: { id: true, code: true, normalBalance: true },
    }),
    prisma.journalLine.groupBy({
      by: ["accountId"],
      where: { journalEntry: { storeId } },
      _sum: { debitAmount: true, creditAmount: true },
    }),
  ]);

  const aggMap = new Map(
    lineAggs.map((row) => [
      row.accountId,
      {
        debit: roundMoney(toDecimal(row._sum.debitAmount ?? 0)),
        credit: roundMoney(toDecimal(row._sum.creditAmount ?? 0)),
      },
    ]),
  );

  const balanceOf = (code: string): string => {
    const acc = accounts.find((a) => a.code === code);
    if (!acc) return "0.00";
    const totals = aggMap.get(acc.id);
    if (!totals) return "0.00";
    const net =
      acc.normalBalance === "DEBIT"
        ? roundMoney(totals.debit.minus(totals.credit))
        : roundMoney(totals.credit.minus(totals.debit));
    return formatFixedMoney(net);
  };

  const checks: IntegrityCheckItem[] = [
    {
      key: "trialBalanceZero",
      label: "General Ledger Trial Balance (Debits = Credits)",
      passed: inv.checks.glTrialBalanceZero,
      expectedValue: inv.totals.totalDebit,
      actualValue: inv.totals.totalCredit,
      details: inv.checks.glTrialBalanceZero
        ? null
        : `Debit ${inv.totals.totalDebit} vs Credit ${inv.totals.totalCredit}`,
    },
    {
      key: "stockQtyMatchesMovements",
      label: "Inventory Balances = Stock Movement Ledger",
      passed: inv.checks.stockLedgerMatchesBalance,
      expectedValue: "0 mismatches",
      actualValue: `${inv.mismatches.balanceVsLedgerMismatches.length} mismatches`,
      details: inv.mismatches.balanceVsLedgerMismatches.slice(0, 3).join("; ") || null,
    },
    {
      key: "batchesMatchTrackedStock",
      label: "Batch Remaining Qty = Tracked Product Stock",
      passed: inv.checks.batchesMatchBatchTrackedBalances,
      expectedValue: "0 mismatches",
      actualValue: `${inv.mismatches.batchMismatches.length} mismatches`,
      details: inv.mismatches.batchMismatches.slice(0, 3).join("; ") || null,
    },
    {
      key: "inventoryAssetMatchesGl1300",
      label: "Inventory Asset Valuation = GL 1300",
      passed: inv.checks.inventoryAssetMatchesGl1300,
      expectedValue: inv.totals.glAccount1300Balance,
      actualValue: inv.totals.sumInventoryAsset,
      details: inv.checks.inventoryAssetMatchesGl1300
        ? null
        : `Sub-ledger ${inv.totals.sumInventoryAsset} vs GL 1300 ${inv.totals.glAccount1300Balance}`,
    },
    {
      key: "customerReceivablesMatchGl1200",
      label: "Customer Udhaar Sub-Ledger = GL 1200",
      passed: ar.ok,
      expectedValue: ar.glAccount1200Balance,
      actualValue: ar.sumReceivables,
      details: ar.mismatches.slice(0, 3).join("; ") || null,
    },
    {
      key: "supplierPayablesMatchGl2000",
      label: "Supplier Payable Sub-Ledger = GL 2000",
      passed: ap.ok,
      expectedValue: ap.glAccount2000Balance,
      actualValue: ap.sumSupplierPayables,
      details: ap.mismatches.slice(0, 3).join("; ") || null,
    },
    {
      key: "cashbookMatchesGl1000",
      label: "Cashbook Net Cash Flow = GL 1000",
      passed: cash.ok,
      expectedValue: cash.glAccount1000Balance,
      actualValue: cash.cashbookNet,
      details: cash.ok
        ? null
        : `Cashbook ${cash.cashbookNet} vs GL 1000 ${cash.glAccount1000Balance}`,
    },
  ];

  const passedCount = checks.filter((c) => c.passed).length;

  return {
    ok: passedCount === checks.length,
    checkedAt: new Date().toISOString(),
    passedCount,
    totalChecks: 7,
    checks,
    controlBalances: {
      cashInHand1000: balanceOf("1000"),
      bankUpi1010: balanceOf("1010"),
      customerReceivables1200: balanceOf("1200"),
      inventoryAsset1300: balanceOf("1300"),
      gstInputCredit1400: balanceOf("1400"),
      supplierPayables2000: balanceOf("2000"),
      gstOutputPayable2100: balanceOf("2100"),
      ownerCapital3000: balanceOf("3000"),
      ownerDrawings3100: balanceOf("3100"),
    },
  };
}
