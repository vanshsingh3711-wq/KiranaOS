import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  withPublicStoreTx,
  withTenantTx,
  withUnscopedAppRoleTx,
} from "@/shared/db/tenant-tx";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;

async function cleanAllTables() {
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

interface TenantFixture {
  businessId: string;
  storeId: string;
  userId: string;
  categoryId: string;
  unitId: string;
  productId: string;
  customerId: string;
  saleId: string;
  journalEntryId: string;
}

async function seedTenantFixture(opts: {
  name: string;
  code: string;
  username: string;
  sku: string;
  storefrontEnabled: boolean;
}): Promise<TenantFixture> {
  const business = await prisma.business.create({
    data: { name: opts.name },
  });

  const store = await prisma.store.create({
    data: {
      businessId: business.id,
      name: `${opts.name} Main`,
      code: opts.code,
      storefrontEnabled: opts.storefrontEnabled,
      onlineOrderingEnabled: opts.storefrontEnabled,
    },
  });

  const user = await prisma.user.create({
    data: {
      storeId: store.id,
      fullName: `${opts.name} Owner`,
      username: opts.username,
      passwordHash: "hashed-test-password",
      role: "OWNER",
    },
  });

  const category = await prisma.category.create({
    data: {
      storeId: store.id,
      name: `Staples ${opts.code}`,
      slug: `staples-${opts.code.toLowerCase()}`,
    },
  });

  const unit = await prisma.unitOfMeasure.create({
    data: {
      storeId: store.id,
      code: "pcs",
      name: "Piece",
      symbol: "pcs",
    },
  });

  const product = await prisma.product.create({
    data: {
      storeId: store.id,
      categoryId: category.id,
      name: `Product ${opts.code}`,
      sku: opts.sku,
      baseUnitId: unit.id,
      defaultPurchaseUnitId: unit.id,
      defaultSaleUnitId: unit.id,
      mrp: "50.00",
      sellingPrice: "45.00",
      onlineVisible: true,
    },
  });

  await prisma.inventoryBalance.create({
    data: {
      storeId: store.id,
      productId: product.id,
      onHandQty: "20.000",
    },
  });

  const customer = await prisma.customer.create({
    data: {
      storeId: store.id,
      name: `Customer ${opts.code}`,
      phone: `999000${opts.code}`,
      passbookToken: `tok-${randomUUID()}`,
    },
  });

  const sale = await prisma.sale.create({
    data: {
      storeId: store.id,
      customerId: customer.id,
      invoiceNumber: `INV-${opts.code}-001`,
      subtotalGross: "45.00",
      taxableAmount: "45.00",
      grandTotal: "45.00",
      paidAmount: "45.00",
      cashierUserId: user.id,
    },
  });

  const journalEntry = await prisma.journalEntry.create({
    data: {
      storeId: store.id,
      entryNumber: `JE-${opts.code}-001`,
      sourceType: "SALE",
      sourceId: sale.id,
      description: `Sale ${opts.code}`,
      actorUserId: user.id,
    },
  });

  return {
    businessId: business.id,
    storeId: store.id,
    userId: user.id,
    categoryId: category.id,
    unitId: unit.id,
    productId: product.id,
    customerId: customer.id,
    saleId: sale.id,
    journalEntryId: journalEntry.id,
  };
}

describe("SaaS Multi-Tenant PostgreSQL RLS & Consistency Triggers (SAAS-003)", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
  });

  beforeEach(async () => {
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("fails closed under kirana_app role when app.current_tenant_id is unset", async () => {
    const tenantA = await seedTenantFixture({
      name: "Shop Alpha",
      code: "001",
      username: "alpha_owner",
      sku: "ALPHA-1",
      storefrontEnabled: true,
    });

    const snapshot = await withUnscopedAppRoleTx(async (tx) => {
      const [businesses, stores, products, sales, customers, journals] = await Promise.all([
        tx.business.findMany(),
        tx.store.findMany(),
        tx.product.findMany(),
        tx.sale.findMany(),
        tx.customer.findMany(),
        tx.journalEntry.findMany(),
      ]);
      return { businesses, stores, products, sales, customers, journals };
    });

    expect(snapshot.businesses).toHaveLength(0);
    expect(snapshot.stores).toHaveLength(0);
    expect(snapshot.products).toHaveLength(0);
    expect(snapshot.sales).toHaveLength(0);
    expect(snapshot.customers).toHaveLength(0);
    expect(snapshot.journals).toHaveLength(0);

    await expect(
      withUnscopedAppRoleTx((tx) =>
        tx.tenantSettings.create({
          data: {
            tenantId: tenantA.businessId,
          },
        }),
      ),
    ).rejects.toThrow(/row-level security policy/);

    await expect(
      withUnscopedAppRoleTx((tx) =>
        tx.customer.create({
          data: {
            tenantId: tenantA.businessId,
            storeId: tenantA.storeId,
            name: "Unscoped Write Attempt",
            passbookToken: `tok-${randomUUID()}`,
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("strictly isolates reads and blocks cross-tenant writes inside withTenantTx", async () => {
    const tenantA = await seedTenantFixture({
      name: "Shop Alpha",
      code: "001",
      username: "alpha_owner",
      sku: "ALPHA-1",
      storefrontEnabled: true,
    });
    const tenantB = await seedTenantFixture({
      name: "Shop Beta",
      code: "002",
      username: "beta_owner",
      sku: "BETA-1",
      storefrontEnabled: false,
    });

    const viewA = await withTenantTx(
      { tenantId: tenantA.businessId, storeId: tenantA.storeId },
      async (tx) => {
        const [
          businesses,
          stores,
          products,
          customers,
          sales,
          journals,
          crossBizLookup,
          crossProductLookup,
        ] = await Promise.all([
          tx.business.findMany(),
          tx.store.findMany(),
          tx.product.findMany(),
          tx.customer.findMany(),
          tx.sale.findMany(),
          tx.journalEntry.findMany(),
          tx.business.findUnique({ where: { id: tenantB.businessId } }),
          tx.product.findUnique({ where: { id: tenantB.productId } }),
        ]);
        return {
          businesses,
          stores,
          products,
          customers,
          sales,
          journals,
          crossBizLookup,
          crossProductLookup,
        };
      },
    );

    expect(viewA.businesses.map((b) => b.id)).toEqual([tenantA.businessId]);
    expect(viewA.stores.map((s) => s.id)).toEqual([tenantA.storeId]);
    expect(viewA.products.map((p) => p.id)).toEqual([tenantA.productId]);
    expect(viewA.customers.map((c) => c.id)).toEqual([tenantA.customerId]);
    expect(viewA.sales.map((s) => s.id)).toEqual([tenantA.saleId]);
    expect(viewA.journals.map((j) => j.id)).toEqual([tenantA.journalEntryId]);
    expect(viewA.crossBizLookup).toBeNull();
    expect(viewA.crossProductLookup).toBeNull();

    const viewB = await withTenantTx(
      { tenantId: tenantB.businessId, storeId: tenantB.storeId },
      async (tx) => ({
        products: await tx.product.findMany(),
        sales: await tx.sale.findMany(),
      }),
    );
    expect(viewB.products.map((p) => p.id)).toEqual([tenantB.productId]);
    expect(viewB.sales.map((s) => s.id)).toEqual([tenantB.saleId]);

    // Cross-tenant mutation inside Tenant A tx must touch 0 Tenant B rows
    const crossUpdateResult = await withTenantTx(
      { tenantId: tenantA.businessId, storeId: tenantA.storeId },
      (tx) =>
        tx.product.updateMany({
          where: { id: tenantB.productId },
          data: { name: "Tampered Name" },
        }),
    );
    expect(crossUpdateResult.count).toBe(0);

    const betaProductAfter = await prisma.product.findUniqueOrThrow({
      where: { id: tenantB.productId },
    });
    expect(betaProductAfter.name).toBe("Product 002");

    // Cross-tenant insert inside Tenant A tx must fail at RLS WITH CHECK and trigger
    await expect(
      withTenantTx({ tenantId: tenantA.businessId, storeId: tenantA.storeId }, (tx) =>
        tx.tenantSettings.create({
          data: {
            tenantId: tenantB.businessId,
          },
        }),
      ),
    ).rejects.toThrow(/row-level security policy/);

    await expect(
      withTenantTx({ tenantId: tenantA.businessId, storeId: tenantA.storeId }, (tx) =>
        tx.customer.create({
          data: {
            tenantId: tenantB.businessId,
            storeId: tenantA.storeId,
            name: "Spoofed Tenant",
            passbookToken: `tok-${randomUUID()}`,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      withTenantTx({ tenantId: tenantA.businessId, storeId: tenantA.storeId }, (tx) =>
        tx.customer.create({
          data: {
            storeId: tenantB.storeId,
            name: "Spoofed Store",
            passbookToken: `tok-${randomUUID()}`,
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("scopes withPublicStoreTx strictly to enabled storefront catalog read-only", async () => {
    const tenantA = await seedTenantFixture({
      name: "Shop Alpha",
      code: "001",
      username: "alpha_owner",
      sku: "ALPHA-1",
      storefrontEnabled: true,
    });
    const tenantB = await seedTenantFixture({
      name: "Shop Beta",
      code: "002",
      username: "beta_owner",
      sku: "BETA-1",
      storefrontEnabled: false,
    });

    const pubA = await withPublicStoreTx(tenantA.storeId, async (tx) => {
      const [stores, products, categories, balances, sales, customers, businesses] =
        await Promise.all([
          tx.store.findMany(),
          tx.product.findMany(),
          tx.category.findMany(),
          tx.inventoryBalance.findMany(),
          tx.sale.findMany(),
          tx.customer.findMany(),
          tx.business.findMany(),
        ]);
      return { stores, products, categories, balances, sales, customers, businesses };
    });

    expect(pubA.stores.map((s) => s.id)).toEqual([tenantA.storeId]);
    expect(pubA.products.map((p) => p.id)).toEqual([tenantA.productId]);
    expect(pubA.categories.map((c) => c.id)).toEqual([tenantA.categoryId]);
    expect(pubA.balances).toHaveLength(1);
    expect(pubA.balances[0]?.storeId).toBe(tenantA.storeId);
    expect(pubA.sales).toHaveLength(0);
    expect(pubA.customers).toHaveLength(0);
    expect(pubA.businesses).toHaveLength(0);

    // Disabled storefront (Store B) cannot be seen via public storefront Store policy
    const disabledStoreView = await withPublicStoreTx(tenantB.storeId, (tx) =>
      tx.store.findUnique({ where: { id: tenantB.storeId } }),
    );
    expect(disabledStoreView).toBeNull();

    // Even when Store B enables storefront, Store A public tx still cannot see Store B products
    await prisma.store.update({
      where: { id: tenantB.storeId },
      data: { storefrontEnabled: true },
    });
    const pubAAfter = await withPublicStoreTx(tenantA.storeId, (tx) => tx.product.findMany());
    expect(pubAAfter.map((p) => p.id)).toEqual([tenantA.productId]);

    // Public context cannot write to catalog tables
    await expect(
      withPublicStoreTx(tenantA.storeId, (tx) =>
        tx.category.create({
          data: {
            tenantId: tenantA.businessId,
            storeId: tenantA.storeId,
            name: "Injected Category",
            slug: "injected-cat",
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("enforces DB-level tenant/store/parent consistency triggers", async () => {
    const tenantA = await seedTenantFixture({
      name: "Shop Alpha",
      code: "001",
      username: "alpha_owner",
      sku: "ALPHA-1",
      storefrontEnabled: true,
    });
    const tenantB = await seedTenantFixture({
      name: "Shop Beta",
      code: "002",
      username: "beta_owner",
      sku: "BETA-1",
      storefrontEnabled: true,
    });

    // Store/tenant mismatch trigger on Product
    await expect(
      prisma.product.create({
        data: {
          tenantId: tenantA.businessId,
          storeId: tenantB.storeId,
          categoryId: tenantB.categoryId,
          name: "Mismatched Product",
          sku: "MISMATCH-1",
          baseUnitId: tenantB.unitId,
          defaultPurchaseUnitId: tenantB.unitId,
          defaultSaleUnitId: tenantB.unitId,
          mrp: "10.00",
          sellingPrice: "10.00",
        },
      }),
    ).rejects.toThrow(/TENANT_STORE_MISMATCH/);

    // Child trigger auto-fills tenantId & storeId from parent Sale when omitted
    const autoSaleItem = await prisma.saleItem.create({
      data: {
        saleId: tenantA.saleId,
        productId: tenantA.productId,
        unitId: tenantA.unitId,
        productNameSnapshot: "Product 001",
        unitSymbolSnapshot: "pcs",
        unitQty: "1.000",
        conversionFactor: "1.000000",
        baseQty: "1.000",
        unitPrice: "45.00",
        mrpSnapshot: "50.00",
        taxModeSnapshot: "INCLUSIVE",
        taxableAmount: "45.00",
        taxAmount: "0.00",
        lineTotal: "45.00",
      },
    });
    expect(autoSaleItem.tenantId).toBe(tenantA.businessId);
    expect(autoSaleItem.storeId).toBe(tenantA.storeId);

    // Child trigger rejects mismatched tenantId
    await expect(
      prisma.saleItem.create({
        data: {
          tenantId: tenantB.businessId,
          storeId: tenantA.storeId,
          saleId: tenantA.saleId,
          productId: tenantA.productId,
          unitId: tenantA.unitId,
          productNameSnapshot: "Product 001",
          unitSymbolSnapshot: "pcs",
          unitQty: "1.000",
          conversionFactor: "1.000000",
          baseQty: "1.000",
          unitPrice: "45.00",
          mrpSnapshot: "50.00",
          taxModeSnapshot: "INCLUSIVE",
          taxableAmount: "45.00",
          taxAmount: "0.00",
          lineTotal: "45.00",
        },
      }),
    ).rejects.toThrow(/TENANT_PARENT_MISMATCH/);

    // Child trigger rejects mismatched storeId
    await expect(
      prisma.saleItem.create({
        data: {
          tenantId: tenantA.businessId,
          storeId: tenantB.storeId,
          saleId: tenantA.saleId,
          productId: tenantA.productId,
          unitId: tenantA.unitId,
          productNameSnapshot: "Product 001",
          unitSymbolSnapshot: "pcs",
          unitQty: "1.000",
          conversionFactor: "1.000000",
          baseQty: "1.000",
          unitPrice: "45.00",
          mrpSnapshot: "50.00",
          taxModeSnapshot: "INCLUSIVE",
          taxableAmount: "45.00",
          taxAmount: "0.00",
          lineTotal: "45.00",
        },
      }),
    ).rejects.toThrow(/STORE_PARENT_MISMATCH/);
  });
});
