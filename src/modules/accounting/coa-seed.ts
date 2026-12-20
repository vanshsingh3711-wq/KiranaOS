import type { AccountType, NormalBalance } from "@prisma/client";
import type { DbTransactionClient } from "@/shared/db/prisma";

interface SeedAccountDef {
  code: string;
  name: string;
  accountType: AccountType;
  normalBalance: NormalBalance;
}

export const SYSTEM_ACCOUNTS: ReadonlyArray<SeedAccountDef> = [
  { code: "1000", name: "Cash in Hand", accountType: "ASSET", normalBalance: "DEBIT" },
  { code: "1010", name: "UPI / Bank / Card Clearing", accountType: "ASSET", normalBalance: "DEBIT" },
  {
    code: "1200",
    name: "Accounts Receivable - Customer Udhaar",
    accountType: "ASSET",
    normalBalance: "DEBIT",
  },
  { code: "1300", name: "Inventory Asset", accountType: "ASSET", normalBalance: "DEBIT" },
  { code: "1400", name: "GST Input Tax Credit", accountType: "ASSET", normalBalance: "DEBIT" },
  {
    code: "2000",
    name: "Accounts Payable - Suppliers",
    accountType: "LIABILITY",
    normalBalance: "CREDIT",
  },
  {
    code: "2100",
    name: "GST Output Tax Payable",
    accountType: "LIABILITY",
    normalBalance: "CREDIT",
  },
  {
    code: "3000",
    name: "Owner Capital / Opening Equity",
    accountType: "EQUITY",
    normalBalance: "CREDIT",
  },
  { code: "3100", name: "Owner Drawings", accountType: "EQUITY", normalBalance: "DEBIT" },
  { code: "4000", name: "Sales Revenue", accountType: "REVENUE", normalBalance: "CREDIT" },
  {
    code: "4100",
    name: "Sales Returns & Allowances",
    accountType: "REVENUE",
    normalBalance: "DEBIT",
  },
  { code: "5000", name: "Cost of Goods Sold", accountType: "COGS", normalBalance: "DEBIT" },
  {
    code: "6100",
    name: "Inventory Shrinkage & Wastage",
    accountType: "EXPENSE",
    normalBalance: "DEBIT",
  },
  {
    code: "6200",
    name: "Cash Register Over/Short",
    accountType: "EXPENSE",
    normalBalance: "DEBIT",
  },
  {
    code: "6300",
    name: "Store Operating Expenses",
    accountType: "EXPENSE",
    normalBalance: "DEBIT",
  },
  {
    code: "6400",
    name: "Invoice Rounding Adjustment",
    accountType: "EXPENSE",
    normalBalance: "DEBIT",
  },
];

export const DEFAULT_EXPENSE_CATEGORIES: ReadonlyArray<{ code: string; name: string }> = [
  { code: "RENT", name: "Rent" },
  { code: "ELECTRICITY", name: "Electricity" },
  { code: "SALARIES", name: "Salaries & Wages" },
  { code: "TRANSPORT", name: "Transportation & Freight" },
  { code: "PACKAGING", name: "Packaging & Carry Bags" },
  { code: "INTERNET", name: "Internet & Phone" },
  { code: "MAINTENANCE", name: "Maintenance & Repairs" },
  { code: "OTHER", name: "Miscellaneous / Other" },
];

export const DEFAULT_PRODUCT_CATEGORIES: ReadonlyArray<{ name: string; slug: string }> = [
  { name: "Atta, Rice & Dal", slug: "atta-rice-dal" },
  { name: "Dairy & Bread", slug: "dairy-bread" },
  { name: "Oil & Ghee", slug: "oil-ghee" },
  { name: "Spices & Masala", slug: "spices-masala" },
  { name: "Biscuits & Snacks", slug: "biscuits-snacks" },
  { name: "Tea, Coffee & Drinks", slug: "tea-coffee-drinks" },
  { name: "Personal Care", slug: "personal-care" },
  { name: "Household & Cleaning", slug: "household-cleaning" },
];

export const DEFAULT_UNITS: ReadonlyArray<{
  code: string;
  name: string;
  symbol: string;
  isDiscrete: boolean;
  measurementType: "COUNT" | "MASS" | "VOLUME" | "OTHER";
}> = [
  { code: "pcs", name: "Pieces", symbol: "pcs", isDiscrete: true, measurementType: "COUNT" },
  { code: "pkt", name: "Packet", symbol: "pkt", isDiscrete: true, measurementType: "COUNT" },
  { code: "box", name: "Box", symbol: "box", isDiscrete: true, measurementType: "COUNT" },
  { code: "ctn", name: "Carton", symbol: "ctn", isDiscrete: true, measurementType: "COUNT" },
  { code: "dz", name: "Dozen", symbol: "dz", isDiscrete: true, measurementType: "COUNT" },
  { code: "kg", name: "Kilogram", symbol: "kg", isDiscrete: false, measurementType: "MASS" },
  { code: "g", name: "Gram", symbol: "g", isDiscrete: false, measurementType: "MASS" },
  { code: "L", name: "Litre", symbol: "L", isDiscrete: false, measurementType: "VOLUME" },
  { code: "ml", name: "Millilitre", symbol: "ml", isDiscrete: false, measurementType: "VOLUME" },
];

export async function seedStoreDefaults(tx: DbTransactionClient, storeId: string): Promise<void> {
  await tx.account.createMany({
    data: SYSTEM_ACCOUNTS.map((acc) => ({
      storeId,
      code: acc.code,
      name: acc.name,
      accountType: acc.accountType,
      normalBalance: acc.normalBalance,
      isSystem: true,
      isActive: true,
    })),
    skipDuplicates: true,
  });

  const operatingExpenseAccount = await tx.account.findUniqueOrThrow({
    where: {
      storeId_code: {
        storeId,
        code: "6300",
      },
    },
  });

  await tx.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((cat) => ({
      storeId,
      code: cat.code,
      name: cat.name,
      accountId: operatingExpenseAccount.id,
      isSystem: true,
      isActive: true,
    })),
    skipDuplicates: true,
  });

  await tx.unitOfMeasure.createMany({
    data: DEFAULT_UNITS.map((unit) => ({
      storeId,
      code: unit.code,
      name: unit.name,
      symbol: unit.symbol,
      isDiscrete: unit.isDiscrete,
      measurementType: unit.measurementType,
    })),
    skipDuplicates: true,
  });

  // Seed default Indian kirana product categories so new stores never hit an empty dropdown
  await tx.category.createMany({
    data: DEFAULT_PRODUCT_CATEGORIES.map((cat) => ({
      storeId,
      name: cat.name,
      slug: cat.slug,
      isActive: true,
    })),
    skipDuplicates: true,
  });
}
