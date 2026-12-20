-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('OPENING_STOCK', 'PURCHASE_IN', 'PURCHASE_RETURN', 'SALE_OUT', 'SALE_RETURN', 'SALE_CANCEL_REVERSAL', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE_WRITE_OFF', 'EXPIRY_WRITE_OFF', 'STOCK_COUNT_GAIN', 'STOCK_COUNT_LOSS');

-- CreateEnum
CREATE TYPE "StockReferenceType" AS ENUM ('OPENING', 'PURCHASE', 'PURCHASE_RETURN', 'SALE', 'SALE_RETURN', 'ADJUSTMENT', 'STOCK_COUNT');

-- CreateEnum
CREATE TYPE "StockCountScopeType" AS ENUM ('FULL', 'CATEGORY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'RECONCILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JournalSourceType" AS ENUM ('OPENING_STOCK', 'OPENING_BALANCE', 'SALE', 'SALE_VOID', 'SALE_RETURN', 'CUSTOMER_PAYMENT', 'PURCHASE', 'PURCHASE_RETURN', 'SUPPLIER_PAYMENT', 'EXPENSE', 'EXPENSE_VOID', 'STOCK_ADJUSTMENT', 'STOCK_COUNT', 'OWNER_TX', 'CASH_VARIANCE');

-- CreateTable
CREATE TABLE "InventoryBalance" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "onHandQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "weightedAvgCost" DECIMAL(16,6) NOT NULL DEFAULT 0,
    "inventoryAssetValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "lastMovementAt" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "InventoryBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryBatch" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "batchNumber" VARCHAR(64) NOT NULL,
    "expiryDate" DATE,
    "receivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purchaseItemId" UUID,
    "receivedQty" DECIMAL(14,3) NOT NULL,
    "remainingQty" DECIMAL(14,3) NOT NULL,
    "unitCost" DECIMAL(16,6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "InventoryBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "batchId" UUID,
    "movementType" "StockMovementType" NOT NULL,
    "quantityDelta" DECIMAL(14,3) NOT NULL,
    "balanceAfter" DECIMAL(14,3) NOT NULL,
    "unitCost" DECIMAL(16,6) NOT NULL,
    "totalCost" DECIMAL(14,2) NOT NULL,
    "displayUnitId" UUID,
    "displayQty" DECIMAL(14,3),
    "conversionFactor" DECIMAL(14,6),
    "referenceType" "StockReferenceType" NOT NULL,
    "referenceId" UUID NOT NULL,
    "reason" TEXT,
    "actorUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockCountSession" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "countNumber" VARCHAR(32) NOT NULL,
    "scopeType" "StockCountScopeType" NOT NULL,
    "categoryId" UUID,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "createdByUserId" UUID NOT NULL,
    "approvedByUserId" UUID,
    "reconciledAt" TIMESTAMPTZ(6),
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "StockCountSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockCountItem" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "systemQtySnapshot" DECIMAL(14,3) NOT NULL,
    "countedQty" DECIMAL(14,3),
    "varianceQty" DECIMAL(14,3),
    "unitCostAtReconcile" DECIMAL(16,6),
    "notes" TEXT,

    CONSTRAINT "StockCountItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "entryNumber" VARCHAR(32) NOT NULL,
    "entryDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceType" "JournalSourceType" NOT NULL,
    "sourceId" UUID NOT NULL,
    "entryTag" VARCHAR(48) NOT NULL DEFAULT 'MAIN',
    "description" TEXT NOT NULL,
    "actorUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" UUID NOT NULL,
    "journalEntryId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "debitAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "creditAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "memo" VARCHAR(200),

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryBalance_productId_key" ON "InventoryBalance"("productId");

-- CreateIndex
CREATE INDEX "InventoryBalance_storeId_onHandQty_idx" ON "InventoryBalance"("storeId", "onHandQty");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryBalance_storeId_productId_key" ON "InventoryBalance"("storeId", "productId");

-- CreateIndex
CREATE INDEX "InventoryBatch_storeId_productId_remainingQty_expiryDate_re_idx" ON "InventoryBatch"("storeId", "productId", "remainingQty", "expiryDate", "receivedAt");

-- CreateIndex
CREATE INDEX "InventoryBatch_storeId_expiryDate_idx" ON "InventoryBatch"("storeId", "expiryDate");

-- CreateIndex
CREATE INDEX "StockMovement_storeId_productId_createdAt_idx" ON "StockMovement"("storeId", "productId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "StockMovement_storeId_referenceType_referenceId_idx" ON "StockMovement"("storeId", "referenceType", "referenceId");

-- CreateIndex
CREATE INDEX "StockMovement_storeId_movementType_createdAt_idx" ON "StockMovement"("storeId", "movementType", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "StockCountSession_storeId_status_createdAt_idx" ON "StockCountSession"("storeId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "StockCountSession_storeId_countNumber_key" ON "StockCountSession"("storeId", "countNumber");

-- CreateIndex
CREATE UNIQUE INDEX "StockCountItem_sessionId_productId_key" ON "StockCountItem"("sessionId", "productId");

-- CreateIndex
CREATE INDEX "JournalEntry_storeId_entryDate_idx" ON "JournalEntry"("storeId", "entryDate" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_storeId_entryNumber_key" ON "JournalEntry"("storeId", "entryNumber");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_storeId_sourceType_sourceId_entryTag_key" ON "JournalEntry"("storeId", "sourceType", "sourceId", "entryTag");

-- CreateIndex
CREATE INDEX "JournalLine_journalEntryId_idx" ON "JournalLine"("journalEntryId");

-- CreateIndex
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- AddForeignKey
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBatch" ADD CONSTRAINT "InventoryBatch_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBatch" ADD CONSTRAINT "InventoryBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "InventoryBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_displayUnitId_fkey" FOREIGN KEY ("displayUnitId") REFERENCES "UnitOfMeasure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountSession" ADD CONSTRAINT "StockCountSession_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountSession" ADD CONSTRAINT "StockCountSession_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountSession" ADD CONSTRAINT "StockCountSession_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountSession" ADD CONSTRAINT "StockCountSession_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountItem" ADD CONSTRAINT "StockCountItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StockCountSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountItem" ADD CONSTRAINT "StockCountItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
