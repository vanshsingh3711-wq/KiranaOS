-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'CUSTOMER_PASSBOOK_UPDATED';

-- AlterEnum
ALTER TYPE "WhatsAppChannelType" ADD VALUE 'PAYMENT_RECEIPT';
ALTER TYPE "WhatsAppChannelType" ADD VALUE 'PASSBOOK_LINK';

-- AlterTable Store
ALTER TABLE "Store" ADD COLUMN "upiId" VARCHAR(120);

-- AlterTable Customer with safe unique backfill before NOT NULL
ALTER TABLE "Customer"
  ADD COLUMN "passbookEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "passbookToken" VARCHAR(64);

UPDATE "Customer"
SET "passbookToken" = replace(gen_random_uuid()::text, '-', '')
WHERE "passbookToken" IS NULL;

ALTER TABLE "Customer"
  ALTER COLUMN "passbookToken" SET NOT NULL;

CREATE UNIQUE INDEX "Customer_passbookToken_key" ON "Customer"("passbookToken");

-- AlterTable WhatsAppOutbox
ALTER TABLE "WhatsAppOutbox" ADD COLUMN "paymentId" UUID;

ALTER TABLE "WhatsAppOutbox"
  ADD CONSTRAINT "WhatsAppOutbox_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "CustomerPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
