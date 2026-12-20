-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'WHATSAPP_OUTBOX_RETRIED';

-- AlterTable
ALTER TABLE "Store" ADD COLUMN     "autoSendWhatsAppBill" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoSendWhatsAppReceipt" BOOLEAN NOT NULL DEFAULT false;
