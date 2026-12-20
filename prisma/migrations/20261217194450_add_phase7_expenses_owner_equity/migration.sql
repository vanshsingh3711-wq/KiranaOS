-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "OwnerTransactionType" AS ENUM ('OWNER_CAPITAL', 'OWNER_DRAWING');

-- AlterEnum
ALTER TYPE "CashbookEntryType" ADD VALUE 'EXPENSE_VOID';

-- CreateTable
CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "expenseNumber" VARCHAR(32) NOT NULL,
    "categoryId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paymentMethod" "SalePaymentMethod" NOT NULL,
    "referenceNumber" VARCHAR(64),
    "payeeName" VARCHAR(160),
    "expenseDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "attachmentUrl" TEXT,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'POSTED',
    "voidReason" TEXT,
    "voidedByUserId" UUID,
    "voidedAt" TIMESTAMPTZ(6),
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerTransaction" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "txType" "OwnerTransactionType" NOT NULL,
    "paymentChannel" "PaymentChannel" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "referenceNumber" VARCHAR(64),
    "txDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "actorUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnerTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Expense_storeId_status_expenseDate_idx" ON "Expense"("storeId", "status", "expenseDate" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Expense_storeId_expenseNumber_key" ON "Expense"("storeId", "expenseNumber");

-- CreateIndex
CREATE INDEX "OwnerTransaction_storeId_txDate_idx" ON "OwnerTransaction"("storeId", "txDate" DESC);

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_voidedByUserId_fkey" FOREIGN KEY ("voidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerTransaction" ADD CONSTRAINT "OwnerTransaction_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerTransaction" ADD CONSTRAINT "OwnerTransaction_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
