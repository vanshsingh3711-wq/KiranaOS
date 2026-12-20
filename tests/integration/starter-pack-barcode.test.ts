import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PRODUCT_CATEGORIES,
  seedStoreDefaults,
} from "@/modules/accounting/coa-seed";
import { lookupExternalBarcodeInfo } from "@/modules/catalog/barcode-lookup.service";
import { computeEan13CheckDigit } from "@/modules/catalog/product-code-gen";
import {
  getStarterPackForStore,
  importStarterPackProducts,
} from "@/modules/catalog/starter-pack.service";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;

async function cleanDb() {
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
}

describe("Kirana Starter Pack, Auto-Seeded Categories & Barcode Lookup", () => {
  beforeAll(async () => {
    const mod = await import("@/shared/db/prisma");
    prisma = mod.prisma;
  });

  beforeEach(async () => {
    await cleanDb();
  });

  afterAll(async () => {
    await cleanDb();
    await prisma.$disconnect();
  });

  it("auto-seeds default kirana categories, imports starter items idempotently with valid barcodes & opening stock, and resolves master barcodes", async () => {
    const biz = await prisma.business.create({
      data: { name: "New Kirana Biz", slug: "new-kirana-biz" },
    });
    const store = await prisma.store.create({
      data: {
        businessId: biz.id,
        name: "New Kirana Store",
        code: "NKS01",
        slug: "new-kirana-store",
      },
    });
    await prisma.$transaction((tx) => seedStoreDefaults(tx, store.id));

    const user = await prisma.user.create({
      data: {
        tenantId: biz.id,
        storeId: store.id,
        fullName: "Owner",
        username: "owner_nks",
        passwordHash: "not-used",
        role: "OWNER",
      },
    });

    // 1. Default kirana categories auto-seeded
    const seededCats = await prisma.category.findMany({ where: { storeId: store.id } });
    expect(seededCats.length).toBe(DEFAULT_PRODUCT_CATEGORIES.length);

    // 2. Starter pack imports packed + loose items cleanly with opening stock
    const res1 = await importStarterPackProducts({
      storeId: store.id,
      actorUserId: user.id,
      canViewCost: true,
      input: {
        items: [
          { code: "STR-DAL-TOOR", sellingPrice: 155, openingStockQty: 10 },
          { code: "STR-SALT-TATA-1", openingStockQty: 5 },
          { code: "STR-OIL-MUST-LOOSE", openingStockQty: 0 },
        ],
      },
    });
    expect(res1.addedCount).toBe(3);
    expect(res1.skippedCount).toBe(0);
    expect(res1.failedCount).toBe(0);

    // Loose item got a valid auto-generated GS1 EAN-13 internal barcode
    const toor = await prisma.product.findFirstOrThrow({
      where: { storeId: store.id, name: "Toor Dal (Loose)" },
      include: { inventoryBalance: true },
    });
    expect(toor.barcode).toMatch(/^200\d{10}$/);
    expect(computeEan13CheckDigit(toor.barcode!.slice(0, 12))).toBe(toor.barcode![12]);
    expect(toor.isLoose).toBe(true);
    expect(toor.measurementType).toBe("MASS");
    expect(Number(toor.sellingPrice.toString())).toBe(155);
    expect(Number(toor.inventoryBalance?.onHandQty.toString())).toBe(10000); // 10 kg in grams

    // Packaged Tata Salt kept its exact FMCG barcode
    const salt = await prisma.product.findFirstOrThrow({
      where: { storeId: store.id, name: "Tata Salt Iodized 1kg" },
    });
    expect(salt.barcode).toBe("8901030865265");

    // Re-running import skips existing items cleanly
    const res2 = await importStarterPackProducts({
      storeId: store.id,
      actorUserId: user.id,
      canViewCost: true,
      input: {
        items: [
          { code: "STR-DAL-TOOR", openingStockQty: 0 },
          { code: "STR-SALT-TATA-1", openingStockQty: 0 },
        ],
      },
    });
    expect(res2.addedCount).toBe(0);
    expect(res2.skippedCount).toBe(2);

    // Listing marks added items accurately
    const pack = await getStarterPackForStore(store.id);
    expect(pack.items.find((i) => i.code === "STR-DAL-TOOR")?.alreadyExists).toBe(true);
    expect(pack.items.find((i) => i.code === "STR-PARLEG-10")?.alreadyExists).toBe(false);

    // GL Trial Balance stays perfectly balanced after opening stock entries
    const gl = await prisma.journalLine.aggregate({
      where: { storeId: store.id },
      _sum: { debitAmount: true, creditAmount: true },
    });
    expect(gl._sum.debitAmount?.toFixed(2)).toBe(gl._sum.creditAmount?.toFixed(2));

    // 3. Barcode lookup resolves master catalog instantly & rejects too-short strings
    const hit = await lookupExternalBarcodeInfo("8901030865265");
    expect(hit?.source).toBe("starter_catalog");
    expect(hit?.name).toBe("Tata Salt Iodized 1kg");
    expect(await lookupExternalBarcodeInfo("12")).toBeNull();
  });
});
