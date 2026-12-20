-- CreateEnum
CREATE TYPE "WhatsAppChannelType" AS ENUM ('BILL_SHARE', 'UDHAAR_REMINDER');

-- CreateEnum
CREATE TYPE "WhatsAppOutboxStatus" AS ENUM ('QUEUED_LINK', 'SENT_API', 'FAILED');

-- DropIndex
DROP INDEX "Customer_name_trgm_idx";

-- DropIndex
DROP INDEX "Product_barcode_trgm_idx";

-- DropIndex
DROP INDEX "Product_brand_trgm_idx";

-- DropIndex
DROP INDEX "Product_name_trgm_idx";

-- DropIndex
DROP INDEX "Product_searchAliases_trgm_idx";

-- DropIndex
DROP INDEX "Product_sku_trgm_idx";

-- DropIndex
DROP INDEX "ProductUnit_unitBarcode_trgm_idx";

-- CreateTable
CREATE TABLE "WhatsAppOutbox" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "customerId" UUID,
    "saleId" UUID,
    "recipientPhone" VARCHAR(32) NOT NULL,
    "messageType" "WhatsAppChannelType" NOT NULL,
    "messageBody" TEXT NOT NULL,
    "waMeUrl" TEXT NOT NULL,
    "status" "WhatsAppOutboxStatus" NOT NULL DEFAULT 'QUEUED_LINK',
    "externalMessageId" VARCHAR(128),
    "errorMessage" TEXT,
    "createdByUserId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WhatsAppOutbox_storeId_createdAt_idx" ON "WhatsAppOutbox"("storeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "WhatsAppOutbox_storeId_customerId_createdAt_idx" ON "WhatsAppOutbox"("storeId", "customerId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "WhatsAppOutbox_storeId_saleId_createdAt_idx" ON "WhatsAppOutbox"("storeId", "saleId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "WhatsAppOutbox" ADD CONSTRAINT "WhatsAppOutbox_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppOutbox" ADD CONSTRAINT "WhatsAppOutbox_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppOutbox" ADD CONSTRAINT "WhatsAppOutbox_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppOutbox" ADD CONSTRAINT "WhatsAppOutbox_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
