import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { StoreIntegrityReport } from "@/modules/accounting/reconciliation.service";
import { resetAllLoginRateLimits } from "@/modules/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";

const execFileAsync = promisify(execFile);

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for integration tests");
}
process.env.DATABASE_URL = testDbUrl;

let prisma: PrismaClient;
let verifyIntegrity: (storeId: string) => Promise<StoreIntegrityReport>;
let postBootstrapOwnerRoute: (req: NextRequest) => Promise<Response>;
let postCategoriesRoute: (req: NextRequest) => Promise<Response>;
let getUnitsRoute: (req: NextRequest) => Promise<Response>;
let postProductsRoute: (req: NextRequest) => Promise<Response>;
let postOpeningStockRoute: (req: NextRequest) => Promise<Response>;
let postOpenRegisterRoute: (req: NextRequest) => Promise<Response>;
let postCloseRegisterRoute: (req: NextRequest) => Promise<Response>;
let postCustomersRoute: (req: NextRequest) => Promise<Response>;
let postSalesRoute: (req: NextRequest) => Promise<Response>;
let postSalesReturnRoute: (req: NextRequest) => Promise<Response>;

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1] ?? "";
}

function makeRequest(
  url: string,
  method: string,
  options?: { body?: unknown; cookie?: string; idempotencyKey?: string },
): NextRequest {
  const headers = new Headers();
  headers.set("host", "localhost:3000");
  headers.set("origin", "http://localhost:3000");
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.cookie}`);
  }
  if (options?.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function cleanAllTables() {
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

describe("Phase 11 Backup -> Wipe -> Restore -> Integrity Drill", () => {
  beforeAll(async () => {
    ({ prisma } = await import("@/shared/db/prisma"));
    ({ verifyIntegrity } = await import("@/modules/accounting/reconciliation.service"));
    ({ POST: postBootstrapOwnerRoute } = await import("@/app/api/v1/bootstrap/owner/route"));
    ({ POST: postCategoriesRoute } = await import("@/app/api/v1/categories/route"));
    ({ GET: getUnitsRoute } = await import("@/app/api/v1/units/route"));
    ({ POST: postProductsRoute } = await import("@/app/api/v1/products/route"));
    ({ POST: postOpeningStockRoute } = await import("@/app/api/v1/inventory/opening-stock/route"));
    ({ POST: postOpenRegisterRoute } = await import("@/app/api/v1/cash-register/open/route"));
    ({ POST: postCloseRegisterRoute } = await import("@/app/api/v1/cash-register/close/route"));
    ({ POST: postCustomersRoute } = await import("@/app/api/v1/customers/route"));
    ({ POST: postSalesRoute } = await import("@/app/api/v1/sales/route"));
    ({ POST: postSalesReturnRoute } = await import("@/app/api/v1/sales-returns/route"));
  });

  beforeEach(async () => {
    resetAllLoginRateLimits();
    await cleanAllTables();
  });

  afterAll(async () => {
    await cleanAllTables();
    await prisma.$disconnect();
  });

  it("creates verified backup, wipes DB cleanly, restores exact state, and passes 7/7 verifyIntegrity()", async () => {
    const bootRes = await postBootstrapOwnerRoute(
      makeRequest("http://localhost:3000/api/v1/bootstrap/owner", "POST", {
        body: {
          businessName: "Phase11 Backup Test Co",
          storeName: "Reliable Kirana",
          ownerName: "Sunil Joshi",
          username: "owner11",
          password: "OwnerPassword1",
        },
      }),
    );
    expect(bootRes.status).toBe(201);
    const ownerCookie = extractSessionCookie(bootRes);
    const store = await prisma.store.findFirstOrThrow();

    const units = (
      await (
        await getUnitsRoute(
          makeRequest("http://localhost:3000/api/v1/units", "GET", { cookie: ownerCookie }),
        )
      ).json()
    ).data as Array<{ id: string; code: string }>;
    const pktId = units.find((u) => u.code === "pkt")!.id;
    const catId = (
      await (
        await postCategoriesRoute(
          makeRequest("http://localhost:3000/api/v1/categories", "POST", {
            cookie: ownerCookie,
            body: { name: "Daily Needs" },
          }),
        )
      ).json()
    ).data.id as string;

    const prod = (
      await (
        await postProductsRoute(
          makeRequest("http://localhost:3000/api/v1/products", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: {
              name: "Tea Powder 250g",
              sku: "TEA-250",
              categoryId: catId,
              baseUnitId: pktId,
              defaultPurchaseUnitId: pktId,
              purchaseToBaseFactor: 1,
              defaultSaleUnitId: pktId,
              saleToBaseFactor: 1,
              purchasePrice: "90.00",
              mrp: "120.00",
              sellingPrice: "120.00",
              gstRate: "0.00",
            },
          }),
        )
      ).json()
    ).data;

    await postOpeningStockRoute(
      makeRequest("http://localhost:3000/api/v1/inventory/opening-stock", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { productId: prod.id, unitId: pktId, qty: "10", unitCost: "90.00" },
      }),
    );

    await postOpenRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/open", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { openingCash: "500.00" },
      }),
    );

    const custId = (
      await (
        await postCustomersRoute(
          makeRequest("http://localhost:3000/api/v1/customers", "POST", {
            cookie: ownerCookie,
            idempotencyKey: randomUUID(),
            body: { name: "Meena Sawant", creditLimit: "2000.00" },
          }),
        )
      ).json()
    ).data.id as string;

    const saleRes = await postSalesRoute(
      makeRequest("http://localhost:3000/api/v1/sales", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          action: "COMPLETE",
          customerId: custId,
          items: [{ productId: prod.id, unitId: pktId, unitQty: "4" }],
          payments: [{ paymentMethod: "CASH", amount: "240.00" }],
          creditAmount: "240.00",
        },
      }),
    );
    const sale = (await saleRes.json()).data;

    await postSalesReturnRoute(
      makeRequest("http://localhost:3000/api/v1/sales-returns", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: {
          originalSaleId: sale.id,
          refundMode: "CASH",
          reason: "1 damaged packet",
          items: [{ saleItemId: sale.items[0].id, qty: "1" }],
        },
      }),
    );

    await postCloseRegisterRoute(
      makeRequest("http://localhost:3000/api/v1/cash-register/close", "POST", {
        cookie: ownerCookie,
        idempotencyKey: randomUUID(),
        body: { countedClosingCash: "620.00" },
      }),
    );

    const preIntegrity = await verifyIntegrity(store.id);
    expect(preIntegrity.ok).toBe(true);

    // Execute backup -> wipe DB -> restore -> verifyIntegrity()
    const backupFile = join(tmpdir(), `kiranaos-test-${Date.now()}.kirana-snapshot.json.gz`);
    try {
      await execFileAsync("./scripts/backup-db.sh", [backupFile, testDbUrl!]);
      expect(existsSync(backupFile)).toBe(true);

      await cleanAllTables();
      expect(await prisma.store.count()).toBe(0);
      expect(await prisma.sale.count()).toBe(0);

      await execFileAsync("./scripts/restore-db.sh", [backupFile, testDbUrl!]);

      expect(await prisma.store.count()).toBe(1);
      expect(await prisma.product.count()).toBe(1);
      expect(await prisma.sale.count()).toBe(1);
      expect(await prisma.salesReturn.count()).toBe(1);

      const postIntegrity = await verifyIntegrity(store.id);
      expect(postIntegrity.ok).toBe(true);
      expect(postIntegrity.passedCount).toBe(7);
      expect(postIntegrity.controlBalances).toEqual(preIntegrity.controlBalances);
    } finally {
      rmSync(backupFile, { force: true });
    }
  }, 30_000);
});
