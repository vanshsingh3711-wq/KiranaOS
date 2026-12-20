-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "PlanCode" AS ENUM ('CORE', 'CORE_ONLINE');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InventoryReservationStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FulfillmentType" AS ENUM ('DELIVERY', 'PICKUP');

-- CreateEnum
CREATE TYPE "OnlinePaymentMethod" AS ENUM ('COD', 'PAY_AT_STORE', 'ONLINE_UPI', 'ONLINE_CARD');

-- CreateEnum
CREATE TYPE "OnlineOrderStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'PREPARING', 'READY_FOR_PICKUP', 'DISPATCHED', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OnlinePaymentStatus" AS ENUM ('UNPAID', 'PENDING', 'PAID', 'FAILED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "OnlineOrderActorType" AS ENUM ('CUSTOMER', 'MERCHANT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "OnlineOrderItemStatus" AS ENUM ('ORDERED', 'PACKED', 'SUBSTITUTED', 'OUT_OF_STOCK', 'CANCELLED');

-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "ownerEmail" VARCHAR(160),
ADD COLUMN     "ownerPhone" VARCHAR(32),
ADD COLUMN     "planCode" "PlanCode" NOT NULL DEFAULT 'CORE',
ADD COLUMN     "slug" VARCHAR(80),
ADD COLUMN     "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "CashRegisterSession" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "CashbookEntry" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "CustomerLedgerEntry" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "CustomerPayment" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "IdempotencyRecord" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "InventoryBalance" ADD COLUMN     "reservedQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "InventoryBatch" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "JournalEntry" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "JournalLine" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "LoginHistory" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "OwnerTransaction" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "maxOrderQty" DECIMAL(14,3),
ADD COLUMN     "onlineDescription" TEXT,
ADD COLUMN     "onlinePriceOverride" DECIMAL(14,2),
ADD COLUMN     "onlineVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "ProductUnit" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "PurchaseItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "PurchaseOrderItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "PurchaseReturn" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "PurchaseReturnItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SalePayment" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SalesReturn" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SalesReturnItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SequenceCounter" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "StockCountItem" ADD COLUMN     "storeId" UUID,
ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "StockCountSession" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Store" ADD COLUMN     "bannerUrl" VARCHAR(500),
ADD COLUMN     "customDomain" VARCHAR(160),
ADD COLUMN     "deliveryEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "deliveryFee" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "estimatedPrepMins" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "freeDeliveryAbove" DECIMAL(14,2),
ADD COLUMN     "logoUrl" VARCHAR(500),
ADD COLUMN     "minOrderAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "onlineOrderingEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "openingHoursJson" JSONB,
ADD COLUMN     "pickupEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "serviceablePincodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "slug" VARCHAR(80),
ADD COLUMN     "storefrontEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "themeAccentColor" VARCHAR(16);

-- AlterTable
ALTER TABLE "StoreTransferItem" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SupplierLedgerEntry" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "SupplierPayment" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "UnitOfMeasure" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "VoiceCommandLog" ADD COLUMN     "tenantId" UUID;

-- AlterTable
ALTER TABLE "WhatsAppOutbox" ADD COLUMN     "tenantId" UUID;

-- CreateTable
CREATE TABLE "TenantSettings" (
    "tenantId" UUID NOT NULL,
    "reservationTtlMinutes" INTEGER NOT NULL DEFAULT 30,
    "allowStorefrontCustomDomain" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "TenantSettings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "planCode" "PlanCode" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startsAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureEntitlement" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "featureKey" VARCHAR(64) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "limitValue" INTEGER,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "FeatureEntitlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserMembership" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "UserRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "UserMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreMembership" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "roleOverride" "UserRole",
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerAccount" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "fullName" VARCHAR(120),
    "email" VARCHAR(160),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CustomerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtpChallenge" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "purpose" VARCHAR(32) NOT NULL DEFAULT 'STOREFRONT_LOGIN',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMPTZ(6),
    "ipAddress" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerSession" (
    "id" UUID NOT NULL,
    "customerAccountId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "revokedAt" TIMESTAMPTZ(6),
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerAddress" (
    "id" UUID NOT NULL,
    "customerAccountId" UUID NOT NULL,
    "label" VARCHAR(48) NOT NULL,
    "recipientName" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "line1" VARCHAR(250) NOT NULL,
    "line2" VARCHAR(250),
    "landmark" VARCHAR(160),
    "city" VARCHAR(100) NOT NULL,
    "pincode" VARCHAR(12) NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerStoreLink" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "customerAccountId" UUID NOT NULL,
    "udhaarCustomerId" UUID,
    "verifiedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerStoreLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineCart" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "customerAccountId" UUID,
    "guestToken" VARCHAR(64),
    "expiresAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OnlineCart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineCartItem" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "cartId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "unitQty" DECIMAL(14,3) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OnlineCartItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineOrder" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "orderNumber" VARCHAR(32) NOT NULL,
    "customerAccountId" UUID NOT NULL,
    "saleId" UUID,
    "fulfillmentType" "FulfillmentType" NOT NULL,
    "orderStatus" "OnlineOrderStatus" NOT NULL DEFAULT 'PENDING',
    "paymentMethod" "OnlinePaymentMethod" NOT NULL,
    "paymentStatus" "OnlinePaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "subtotalGross" DECIMAL(14,2) NOT NULL,
    "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deliveryFee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL(14,2) NOT NULL,
    "adjustedGrandTotal" DECIMAL(14,2),
    "requiresCustomerApproval" BOOLEAN NOT NULL DEFAULT false,
    "adjustmentNote" TEXT,
    "customerNotes" TEXT,
    "rejectionOrCancelReason" TEXT,
    "deliveryAddressJson" JSONB,
    "deliveryPincode" VARCHAR(12),
    "assignedDeliveryNote" TEXT,
    "acceptedAt" TIMESTAMPTZ(6),
    "preparingAt" TIMESTAMPTZ(6),
    "readyAt" TIMESTAMPTZ(6),
    "dispatchedAt" TIMESTAMPTZ(6),
    "deliveredAt" TIMESTAMPTZ(6),
    "cancelledAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OnlineOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineOrderItem" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "productNameSnapshot" VARCHAR(180) NOT NULL,
    "unitSymbolSnapshot" VARCHAR(16) NOT NULL,
    "orderedUnitQty" DECIMAL(14,3) NOT NULL,
    "actualUnitQty" DECIMAL(14,3) NOT NULL,
    "conversionFactor" DECIMAL(14,6) NOT NULL,
    "orderedBaseQty" DECIMAL(14,3) NOT NULL,
    "actualBaseQty" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(14,2) NOT NULL,
    "taxModeSnapshot" "TaxMode" NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(14,2) NOT NULL,
    "substituteProductId" UUID,
    "substituteProductName" VARCHAR(180),
    "status" "OnlineOrderItemStatus" NOT NULL DEFAULT 'ORDERED',

    CONSTRAINT "OnlineOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineOrderEvent" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "actorType" "OnlineOrderActorType" NOT NULL,
    "actorUserId" UUID,
    "customerAccountId" UUID,
    "fromStatus" "OnlineOrderStatus",
    "toStatus" "OnlineOrderStatus" NOT NULL,
    "note" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnlineOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnlineOrderPayment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "paymentMethod" "OnlinePaymentMethod" NOT NULL,
    "paymentStatus" "OnlinePaymentStatus" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "provider" VARCHAR(64),
    "externalPaymentId" VARCHAR(128),
    "referenceNumber" VARCHAR(64),
    "collectedByUserId" UUID,
    "paidAt" TIMESTAMPTZ(6),
    "refundedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OnlineOrderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryReservation" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "reservedBaseQty" DECIMAL(14,3) NOT NULL,
    "status" "InventoryReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "releasedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryReservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Subscription_tenantId_status_idx" ON "Subscription"("tenantId", "status");

-- CreateIndex
CREATE INDEX "FeatureEntitlement_tenantId_idx" ON "FeatureEntitlement"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "FeatureEntitlement_tenantId_featureKey_key" ON "FeatureEntitlement"("tenantId", "featureKey");

-- CreateIndex
CREATE INDEX "UserMembership_userId_isActive_idx" ON "UserMembership"("userId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "UserMembership_tenantId_userId_key" ON "UserMembership"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "StoreMembership_tenantId_storeId_isActive_idx" ON "StoreMembership"("tenantId", "storeId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "StoreMembership_membershipId_storeId_key" ON "StoreMembership"("membershipId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccount_phone_key" ON "CustomerAccount"("phone");

-- CreateIndex
CREATE INDEX "OtpChallenge_phone_purpose_createdAt_idx" ON "OtpChallenge"("phone", "purpose", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "OtpChallenge_expiresAt_idx" ON "OtpChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerSession_tokenHash_key" ON "CustomerSession"("tokenHash");

-- CreateIndex
CREATE INDEX "CustomerSession_customerAccountId_revokedAt_expiresAt_idx" ON "CustomerSession"("customerAccountId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "CustomerAddress_customerAccountId_isDefault_idx" ON "CustomerAddress"("customerAccountId", "isDefault");

-- CreateIndex
CREATE INDEX "CustomerStoreLink_tenantId_storeId_idx" ON "CustomerStoreLink"("tenantId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerStoreLink_storeId_customerAccountId_key" ON "CustomerStoreLink"("storeId", "customerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "OnlineCart_guestToken_key" ON "OnlineCart"("guestToken");

-- CreateIndex
CREATE INDEX "OnlineCart_tenantId_storeId_idx" ON "OnlineCart"("tenantId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "OnlineCart_storeId_customerAccountId_key" ON "OnlineCart"("storeId", "customerAccountId");

-- CreateIndex
CREATE INDEX "OnlineCartItem_tenantId_storeId_idx" ON "OnlineCartItem"("tenantId", "storeId");

-- CreateIndex
CREATE UNIQUE INDEX "OnlineCartItem_cartId_productId_unitId_key" ON "OnlineCartItem"("cartId", "productId", "unitId");

-- CreateIndex
CREATE UNIQUE INDEX "OnlineOrder_saleId_key" ON "OnlineOrder"("saleId");

-- CreateIndex
CREATE INDEX "OnlineOrder_tenantId_storeId_createdAt_idx" ON "OnlineOrder"("tenantId", "storeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "OnlineOrder_storeId_orderStatus_createdAt_idx" ON "OnlineOrder"("storeId", "orderStatus", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "OnlineOrder_customerAccountId_createdAt_idx" ON "OnlineOrder"("customerAccountId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "OnlineOrder_storeId_orderNumber_key" ON "OnlineOrder"("storeId", "orderNumber");

-- CreateIndex
CREATE INDEX "OnlineOrderItem_tenantId_storeId_idx" ON "OnlineOrderItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "OnlineOrderItem_orderId_idx" ON "OnlineOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "OnlineOrderEvent_tenantId_storeId_idx" ON "OnlineOrderEvent"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "OnlineOrderEvent_orderId_createdAt_idx" ON "OnlineOrderEvent"("orderId", "createdAt" ASC);

-- CreateIndex
CREATE INDEX "OnlineOrderPayment_tenantId_storeId_idx" ON "OnlineOrderPayment"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "OnlineOrderPayment_orderId_idx" ON "OnlineOrderPayment"("orderId");

-- CreateIndex
CREATE INDEX "InventoryReservation_tenantId_storeId_status_idx" ON "InventoryReservation"("tenantId", "storeId", "status");

-- CreateIndex
CREATE INDEX "InventoryReservation_storeId_productId_status_idx" ON "InventoryReservation"("storeId", "productId", "status");

-- CreateIndex
CREATE INDEX "InventoryReservation_status_expiresAt_idx" ON "InventoryReservation"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Account_tenantId_storeId_idx" ON "Account"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_storeId_createdAt_idx" ON "AuditLog"("tenantId", "storeId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Business_slug_key" ON "Business"("slug");

-- CreateIndex
CREATE INDEX "CashRegisterSession_tenantId_storeId_idx" ON "CashRegisterSession"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "CashbookEntry_tenantId_storeId_idx" ON "CashbookEntry"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Category_tenantId_storeId_idx" ON "Category"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Customer_tenantId_storeId_idx" ON "Customer"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "CustomerLedgerEntry_tenantId_storeId_idx" ON "CustomerLedgerEntry"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "CustomerPayment_tenantId_storeId_idx" ON "CustomerPayment"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Expense_tenantId_storeId_idx" ON "Expense"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "ExpenseCategory_tenantId_storeId_idx" ON "ExpenseCategory"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_tenantId_storeId_idx" ON "IdempotencyRecord"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "InventoryBalance_tenantId_storeId_idx" ON "InventoryBalance"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "InventoryBatch_tenantId_storeId_idx" ON "InventoryBatch"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "JournalEntry_tenantId_storeId_idx" ON "JournalEntry"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "JournalLine_tenantId_storeId_idx" ON "JournalLine"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "LoginHistory_tenantId_storeId_createdAt_idx" ON "LoginHistory"("tenantId", "storeId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "OwnerTransaction_tenantId_storeId_idx" ON "OwnerTransaction"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Product_tenantId_storeId_isActive_idx" ON "Product"("tenantId", "storeId", "isActive");

-- CreateIndex
CREATE INDEX "ProductUnit_tenantId_storeId_idx" ON "ProductUnit"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Purchase_tenantId_storeId_idx" ON "Purchase"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "PurchaseItem_tenantId_storeId_idx" ON "PurchaseItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_tenantId_storeId_idx" ON "PurchaseOrder"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_tenantId_storeId_idx" ON "PurchaseOrderItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_tenantId_storeId_idx" ON "PurchaseReturn"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "PurchaseReturnItem_tenantId_storeId_idx" ON "PurchaseReturnItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Sale_tenantId_storeId_saleDate_idx" ON "Sale"("tenantId", "storeId", "saleDate" DESC);

-- CreateIndex
CREATE INDEX "SaleItem_tenantId_storeId_idx" ON "SaleItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SalePayment_tenantId_storeId_idx" ON "SalePayment"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SalesReturn_tenantId_storeId_idx" ON "SalesReturn"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SalesReturnItem_tenantId_storeId_idx" ON "SalesReturnItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SequenceCounter_tenantId_storeId_idx" ON "SequenceCounter"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "Session_tenantId_storeId_idx" ON "Session"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "StockCountItem_tenantId_storeId_idx" ON "StockCountItem"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "StockCountSession_tenantId_storeId_idx" ON "StockCountSession"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "StockMovement_tenantId_storeId_createdAt_idx" ON "StockMovement"("tenantId", "storeId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Store_slug_key" ON "Store"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Store_customDomain_key" ON "Store"("customDomain");

-- CreateIndex
CREATE INDEX "StoreTransferItem_tenantId_idx" ON "StoreTransferItem"("tenantId");

-- CreateIndex
CREATE INDEX "Supplier_tenantId_storeId_idx" ON "Supplier"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SupplierLedgerEntry_tenantId_storeId_idx" ON "SupplierLedgerEntry"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "SupplierPayment_tenantId_storeId_idx" ON "SupplierPayment"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "UnitOfMeasure_tenantId_storeId_idx" ON "UnitOfMeasure"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "User_tenantId_storeId_idx" ON "User"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "VoiceCommandLog_tenantId_storeId_idx" ON "VoiceCommandLog"("tenantId", "storeId");

-- CreateIndex
CREATE INDEX "WhatsAppOutbox_tenantId_storeId_idx" ON "WhatsAppOutbox"("tenantId", "storeId");

-- AddForeignKey
ALTER TABLE "IdempotencyRecord" ADD CONSTRAINT "IdempotencyRecord_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoginHistory" ADD CONSTRAINT "LoginHistory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseCategory" ADD CONSTRAINT "ExpenseCategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UnitOfMeasure" ADD CONSTRAINT "UnitOfMeasure_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBatch" ADD CONSTRAINT "InventoryBatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountSession" ADD CONSTRAINT "StockCountSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountItem" ADD CONSTRAINT "StockCountItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountItem" ADD CONSTRAINT "StockCountItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceCounter" ADD CONSTRAINT "SequenceCounter_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierLedgerEntry" ADD CONSTRAINT "SupplierLedgerEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseItem" ADD CONSTRAINT "PurchaseItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturn" ADD CONSTRAINT "PurchaseReturn_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturnItem" ADD CONSTRAINT "PurchaseReturnItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashbookEntry" ADD CONSTRAINT "CashbookEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLedgerEntry" ADD CONSTRAINT "CustomerLedgerEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleItem" ADD CONSTRAINT "SaleItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturn" ADD CONSTRAINT "SalesReturn_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnItem" ADD CONSTRAINT "SalesReturnItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnItem" ADD CONSTRAINT "SalesReturnItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerTransaction" ADD CONSTRAINT "OwnerTransaction_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WhatsAppOutbox" ADD CONSTRAINT "WhatsAppOutbox_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreTransferItem" ADD CONSTRAINT "StoreTransferItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceCommandLog" ADD CONSTRAINT "VoiceCommandLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantSettings" ADD CONSTRAINT "TenantSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeatureEntitlement" ADD CONSTRAINT "FeatureEntitlement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserMembership" ADD CONSTRAINT "UserMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserMembership" ADD CONSTRAINT "UserMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "UserMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMembership" ADD CONSTRAINT "StoreMembership_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerSession" ADD CONSTRAINT "CustomerSession_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerStoreLink" ADD CONSTRAINT "CustomerStoreLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerStoreLink" ADD CONSTRAINT "CustomerStoreLink_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerStoreLink" ADD CONSTRAINT "CustomerStoreLink_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerStoreLink" ADD CONSTRAINT "CustomerStoreLink_udhaarCustomerId_fkey" FOREIGN KEY ("udhaarCustomerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCart" ADD CONSTRAINT "OnlineCart_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCart" ADD CONSTRAINT "OnlineCart_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCart" ADD CONSTRAINT "OnlineCart_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCartItem" ADD CONSTRAINT "OnlineCartItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCartItem" ADD CONSTRAINT "OnlineCartItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCartItem" ADD CONSTRAINT "OnlineCartItem_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "OnlineCart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCartItem" ADD CONSTRAINT "OnlineCartItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineCartItem" ADD CONSTRAINT "OnlineCartItem_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "UnitOfMeasure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrder" ADD CONSTRAINT "OnlineOrder_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "UnitOfMeasure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderItem" ADD CONSTRAINT "OnlineOrderItem_substituteProductId_fkey" FOREIGN KEY ("substituteProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderEvent" ADD CONSTRAINT "OnlineOrderEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderEvent" ADD CONSTRAINT "OnlineOrderEvent_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderEvent" ADD CONSTRAINT "OnlineOrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderEvent" ADD CONSTRAINT "OnlineOrderEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderEvent" ADD CONSTRAINT "OnlineOrderEvent_customerAccountId_fkey" FOREIGN KEY ("customerAccountId") REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderPayment" ADD CONSTRAINT "OnlineOrderPayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderPayment" ADD CONSTRAINT "OnlineOrderPayment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderPayment" ADD CONSTRAINT "OnlineOrderPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnlineOrderPayment" ADD CONSTRAINT "OnlineOrderPayment_collectedByUserId_fkey" FOREIGN KEY ("collectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryReservation" ADD CONSTRAINT "InventoryReservation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryReservation" ADD CONSTRAINT "InventoryReservation_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryReservation" ADD CONSTRAINT "InventoryReservation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OnlineOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryReservation" ADD CONSTRAINT "InventoryReservation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

