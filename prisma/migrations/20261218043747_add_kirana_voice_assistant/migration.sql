-- CreateEnum
CREATE TYPE "VoiceIntentType" AS ENUM ('ADD_TO_CART', 'CREATE_SALE', 'CUSTOMER_CREDIT', 'CUSTOMER_REPAYMENT', 'EXPENSE_ENTRY', 'STOCK_ADJUSTMENT', 'PURCHASE_ENTRY', 'QUERY_SALES', 'QUERY_STOCK', 'QUERY_UDHAAR', 'CANCEL_LAST', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "VoiceCommandStatus" AS ENUM ('PARSED', 'NEEDS_CLARIFICATION', 'AWAITING_CONFIRMATION', 'EXECUTED', 'CANCELLED', 'REJECTED', 'LOW_CONFIDENCE');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'VOICE_COMMAND_EXECUTED';

-- CreateTable
CREATE TABLE "VoiceCommandLog" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "locale" VARCHAR(16) NOT NULL,
    "transcript" TEXT NOT NULL,
    "recognitionConfidence" DECIMAL(4,3),
    "detectedIntent" "VoiceIntentType" NOT NULL,
    "status" "VoiceCommandStatus" NOT NULL,
    "resolvedSummary" TEXT,
    "parsedPayloadJson" JSONB,
    "executedEntityType" VARCHAR(64),
    "executedEntityId" VARCHAR(64),
    "errorMessage" TEXT,
    "spokenResponse" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceCommandLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VoiceCommandLog_storeId_createdAt_idx" ON "VoiceCommandLog"("storeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VoiceCommandLog_storeId_actorUserId_createdAt_idx" ON "VoiceCommandLog"("storeId", "actorUserId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "VoiceCommandLog" ADD CONSTRAINT "VoiceCommandLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCommandLog" ADD CONSTRAINT "VoiceCommandLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
