-- CreateEnum
CREATE TYPE "StoreTransferStatus" AS ENUM ('COMPLETED');

-- AlterEnum
ALTER TYPE "JournalSourceType" ADD VALUE 'INTER_STORE_TRANSFER';

-- AlterEnum
ALTER TYPE "SequenceDocType" ADD VALUE 'TRANSFER';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_OUT';
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_IN';

-- AlterEnum
ALTER TYPE "StockReferenceType" ADD VALUE 'TRANSFER';

-- CreateTable
CREATE TABLE "StoreTransfer" (
    "id" UUID NOT NULL,
    "businessId" UUID NOT NULL,
    "transferNumber" VARCHAR(32) NOT NULL,
    "sourceStoreId" UUID NOT NULL,
    "destinationStoreId" UUID NOT NULL,
    "status" "StoreTransferStatus" NOT NULL DEFAULT 'COMPLETED',
    "notes" TEXT,
    "totalCostValue" DECIMAL(14,2) NOT NULL,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreTransferItem" (
    "id" UUID NOT NULL,
    "transferId" UUID NOT NULL,
    "sourceProductId" UUID NOT NULL,
    "destinationProductId" UUID NOT NULL,
    "skuSnapshot" VARCHAR(64) NOT NULL,
    "productNameSnapshot" VARCHAR(180) NOT NULL,
    "baseQty" DECIMAL(14,3) NOT NULL,
    "wacUnitCost" DECIMAL(16,6) NOT NULL,
    "lineCostTotal" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "StoreTransferItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StoreTransfer_businessId_createdAt_idx" ON "StoreTransfer"("businessId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "StoreTransfer_businessId_transferNumber_key" ON "StoreTransfer"("businessId", "transferNumber");

-- CreateIndex
CREATE INDEX "StoreTransferItem_transferId_idx" ON "StoreTransferItem"("transferId");

-- AddForeignKey
ALTER TABLE "StoreTransfer" ADD CONSTRAINT "StoreTransfer_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransfer" ADD CONSTRAINT "StoreTransfer_sourceStoreId_fkey" FOREIGN KEY ("sourceStoreId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransfer" ADD CONSTRAINT "StoreTransfer_destinationStoreId_fkey" FOREIGN KEY ("destinationStoreId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransfer" ADD CONSTRAINT "StoreTransfer_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransferItem" ADD CONSTRAINT "StoreTransferItem_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "StoreTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransferItem" ADD CONSTRAINT "StoreTransferItem_sourceProductId_fkey" FOREIGN KEY ("sourceProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransferItem" ADD CONSTRAINT "StoreTransferItem_destinationProductId_fkey" FOREIGN KEY ("destinationProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
