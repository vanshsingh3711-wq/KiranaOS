import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

export async function cleanTestDb(explicitUrl?: string): Promise<void> {
  const testDbUrl = explicitUrl ?? process.env.DATABASE_URL_TEST;
  if (!testDbUrl || !testDbUrl.includes("_test")) {
    throw new Error("DATABASE_URL_TEST containing '_test' is required for Playwright E2E tests");
  }

  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  try {
    await prisma.customerRecommendationProfile.deleteMany({});
    await prisma.customerProductInteraction.deleteMany({});
    await prisma.recommendationImpression.deleteMany({});
    await prisma.productEvent.deleteMany({});
    await prisma.productRecommendation.deleteMany({});
    await prisma.productCoPurchase.deleteMany({});
    await prisma.productPopularity.deleteMany({});
    await prisma.productRelation.deleteMany({});
    await prisma.merchantRecommendationRule.deleteMany({});
    await prisma.recommendationConfig.deleteMany({});
    await prisma.inventoryReservation.deleteMany({});
    await prisma.onlineOrderPayment.deleteMany({});
    await prisma.onlineOrderEvent.deleteMany({});
    await prisma.onlineOrderItem.deleteMany({});
    await prisma.onlineOrder.deleteMany({});
    await prisma.onlineCartItem.deleteMany({});
    await prisma.onlineCart.deleteMany({});
    await prisma.customerStoreLink.deleteMany({});
    await prisma.customerAddress.deleteMany({});
    await prisma.customerSession.deleteMany({});
    await prisma.otpChallenge.deleteMany({});
    await prisma.customerAccount.deleteMany({});
    await prisma.featureEntitlement.deleteMany({});
    await prisma.subscription.deleteMany({});
    await prisma.tenantSettings.deleteMany({});
    await prisma.storeMembership.deleteMany({});
    await prisma.userMembership.deleteMany({});
    await prisma.whatsAppOutbox.deleteMany({});
    await prisma.voiceCommandLog.deleteMany({});
    await prisma.storeTransferItem.deleteMany({});
    await prisma.storeTransfer.deleteMany({});
    await prisma.sale.updateMany({ data: { exchangeForReturnId: null } });
    await prisma.salesReturnItem.deleteMany({});
    await prisma.salesReturn.deleteMany({});
    await prisma.customerPayment.deleteMany({});
    await prisma.customerLedgerEntry.deleteMany({});
    await prisma.salePayment.deleteMany({});
    await prisma.saleItem.deleteMany({});
    await prisma.sale.deleteMany({});
    await prisma.customer.deleteMany({});
    await prisma.expense.deleteMany({});
    await prisma.ownerTransaction.deleteMany({});
    await prisma.cashbookEntry.deleteMany({});
    await prisma.cashRegisterSession.deleteMany({});
    await prisma.purchaseReturnItem.deleteMany({});
    await prisma.purchaseReturn.deleteMany({});
    await prisma.supplierPayment.deleteMany({});
    await prisma.supplierLedgerEntry.deleteMany({});
    await prisma.stockCountItem.deleteMany({});
    await prisma.stockCountSession.deleteMany({});
    await prisma.stockMovement.deleteMany({});
    await prisma.inventoryBatch.deleteMany({});
    await prisma.inventoryBalance.deleteMany({});
    await prisma.purchaseItem.deleteMany({});
    await prisma.purchase.deleteMany({});
    await prisma.purchaseOrderItem.deleteMany({});
    await prisma.purchaseOrder.deleteMany({});
    await prisma.supplier.deleteMany({});
    await prisma.journalLine.deleteMany({});
    await prisma.journalEntry.deleteMany({});
    await prisma.productUnit.deleteMany({});
    await prisma.product.deleteMany({});
    await prisma.category.deleteMany({});
    await prisma.idempotencyRecord.deleteMany({});
    await prisma.auditLog.deleteMany({});
    await prisma.loginHistory.deleteMany({});
    await prisma.session.deleteMany({});
    await prisma.sequenceCounter.deleteMany({});
    await prisma.expenseCategory.deleteMany({});
    await prisma.unitOfMeasure.deleteMany({});
    await prisma.account.deleteMany({});
    await prisma.user.deleteMany({});
    await prisma.store.deleteMany({});
    await prisma.business.deleteMany({});
  } finally {
    await prisma.$disconnect();
  }
}
