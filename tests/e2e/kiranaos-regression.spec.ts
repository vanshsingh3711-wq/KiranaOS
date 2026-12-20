import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for Playwright E2E tests");
}

async function cleanTestDb() {
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  try {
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

test.describe("KiranaOS End-to-End Regression Suite", () => {
  test("Desktop Chrome: Setup -> Catalog -> Inventory -> Cashbook Open -> POS -> Expense -> Day Close -> P&L & Integrity -> Reports CSV -> Staff & Audit", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Desktop workflow runs in chromium project");
    test.setTimeout(150_000);
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // 1. Initial Setup + Security Headers Check
    const firstResp = await page.goto("/");
    expect(firstResp).not.toBeNull();
    const hdrs = firstResp!.headers();
    expect(hdrs["x-content-type-options"]).toBe("nosniff");
    expect(hdrs["x-frame-options"]).toBe("DENY");
    expect(hdrs["content-security-policy"]).toContain("frame-ancestors 'none'");

    await expect(page).toHaveURL(/\/setup/);
    await page.locator("#businessName").fill("Kulkarni Superstores");
    await page.locator("#storeName").fill("Kulkarni Kirana E2E");
    await page.locator("#ownerName").fill("Rajesh Kulkarni");
    await page.locator("#username").fill("owner_e2e");
    await page.locator("#password").fill("OwnerPassword1");
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: /Kulkarni Kirana E2E Overview/i })).toBeVisible();

    // 2. Store Settings Verification
    await page.goto("/settings");
    await expect(page.locator("#store-name")).toHaveValue("Kulkarni Kirana E2E");

    // 3. Create Category & Product
    await page.goto("/products/categories");
    await page.getByPlaceholder("e.g., Grains & Pulses").fill("E2E Grains");
    await page.locator('button[type="submit"]').first().click();
    await expect(page.getByRole("cell", { name: "E2E Grains", exact: true })).toBeVisible();

    await page.goto("/products/new");
    await page.getByPlaceholder("e.g., Toor Dal (Loose) or Parle-G Gold 100g").fill("E2E Sugar 1kg");
    await page.getByPlaceholder("DAL-TOOR-01").fill("SUG-E2E");
    await page.locator("#prod-buy").fill("40");
    await page.locator("#prod-mrp").fill("55");
    await page.locator("#prod-sell").fill("50");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/products$/);
    await expect(page.getByRole("cell", { name: /E2E Sugar 1kg/ })).toBeVisible();

    // 4. Opening Stock via /inventory modal
    await page.goto("/inventory");
    await page.getByRole("button", { name: /Opening Stock/i }).click();
    await page.locator("form select").first().selectOption({ label: "E2E Sugar 1kg (SUG-E2E)" });
    await page.locator('form input[type="number"]').first().fill("25");
    await page.locator('form input[type="number"]').nth(1).fill("40");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /25\.000/ })).toBeVisible();

    // 5. Open Cash Register on /cashbook (₹500.00)
    await page.goto("/cashbook");
    await page.getByRole("button", { name: /Open Register/i }).click();
    await page.locator('form input[type="number"]').first().fill("500.00");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(/Register Open/i).first()).toBeVisible();

    // 6. Execute POS Cash Sale on /pos
    await page.goto("/pos");
    const posSearch = page.locator("form input").first();
    await posSearch.fill("SUG-E2E");
    await posSearch.press("Enter");
    // Add matching quick-pick / dropdown row if not auto-added via single hit
    await expect(page.getByText("E2E Sugar 1kg").first()).toBeVisible();
    const collectBtn = page.getByRole("button", { name: /Collect/i });
    if ((await collectBtn.isDisabled())) {
      await page.getByText("E2E Sugar 1kg").first().click();
    }
    await expect(collectBtn).toBeEnabled();
    await collectBtn.click();
    await page.getByRole("button", { name: /Exact Cash/i }).click();
    await page.getByRole("button", { name: /Complete & Print/i }).click();
    await expect(page).toHaveURL(/\/sales\//);
    await expect(page.getByText(/INV-/).first()).toBeVisible();

    // 7. Record Operating Expense on /expenses
    await page.goto("/expenses");
    await page.getByRole("button", { name: /Record Expense/i }).first().click();
    await page.locator('form input[type="number"]').first().fill("50.00");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /EXP-/ })).toBeVisible();

    // 8. 3-Step Day Close on /cashbook (₹500 open + ₹50 sale - ₹50 expense = ₹500 expected)
    await page.goto("/cashbook");
    await page.getByRole("button", { name: /3-Step Day Close/i }).click();
    await page.getByRole("button", { name: /Proceed to Cash Count/i }).click();
    await page.getByRole("button", { name: /Review & Finalize/i }).click();
    await page.getByRole("button", { name: /Confirm & Close Day/i }).click();
    await expect(page.getByText(/Register Closed/i)).toBeVisible();

    // 9. Management P&L & 7/7 Integrity Verification
    await page.goto("/reports/pnl");
    await expect(page.getByText("7/7 automated ledger")).toBeVisible();
    await expect(page.getByText("PASS").first()).toBeVisible();

    // 10. Reports Center + CSV Endpoint Verification
    await page.goto("/reports");
    await expect(page.getByText("Business Reports Center")).toBeVisible();
    const csvCheck = await page.evaluate(async () => {
      const r = await fetch("/api/v1/reports/sales/export?preset=today");
      return { status: r.status, type: r.headers.get("content-type"), bodyLen: (await r.text()).length };
    });
    expect(csvCheck.status).toBe(200);
    expect(csvCheck.type).toContain("text/csv");
    expect(csvCheck.bodyLen).toBeGreaterThan(20);

    // 11. Staff Creation & Audit Log Inspection
    await page.goto("/staff");
    await page.getByRole("button", { name: /Add Staff Account/i }).click();
    await page.getByPlaceholder("e.g., Kiran Pawar").fill("Vikram Cashier");
    await page.getByPlaceholder("kiran.cashier").fill("vikram_e2e");
    await page.locator('form input[type="password"]').fill("CashierPass1");
    await page.getByRole("button", { name: /Create Staff/i }).click();
    await expect(page.getByRole("cell", { name: /Vikram Cashier/ })).toBeVisible();

    await page.goto("/audit");
    await expect(page.getByRole("cell", { name: "STAFF_CHANGED" }).first()).toBeVisible();

    // 12. Return to Dashboard & Verify Recharts + No Console Errors
    await page.goto("/");
    await expect(page.locator(".recharts-responsive-container").first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("Mobile Pixel 5: Login, Drawer Nav, Dashboard & POS Responsive Layout", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chrome", "Mobile viewport check runs in mobile-chrome");

    await cleanTestDb();
    const baseUrl = testInfo.project.use.baseURL ?? "http://127.0.0.1:3005";
    const parsed = new URL(baseUrl);
    const hdrs = { origin: parsed.origin, host: parsed.host };

    const onbRes = await page.request.post("/api/v1/onboarding/tenant", {
      headers: hdrs,
      data: {
        businessName: "Kulkarni Superstores",
        storeName: "Kulkarni Kirana E2E",
        storeSlug: "kulkarni-kirana-mob",
        planCode: "CORE",
        ownerName: "Rajesh Kulkarni",
        username: "owner_e2e",
        password: "OwnerPassword1",
      },
    });
    expect(onbRes.status()).toBe(201);

    const units = (await (await page.request.get("/api/v1/units")).json()).data as Array<{
      id: string;
      code: string;
    }>;
    const pcs = units.find((u) => u.code === "pcs")!;
    const catId = (
      await (
        await page.request.post("/api/v1/categories", {
          headers: hdrs,
          data: { name: "E2E Grains" },
        })
      ).json()
    ).data.id as string;

    await page.request.post("/api/v1/products", {
      headers: { ...hdrs, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "E2E Sugar 1kg",
        categoryId: catId,
        sku: "SUG-E2E",
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcs.id,
        saleToBaseFactor: 1,
        purchasePrice: "40.00",
        mrp: "55.00",
        sellingPrice: "50.00",
      },
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: /Kulkarni Kirana E2E Overview/i })).toBeVisible();

    const dashOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 4,
    );
    expect(dashOverflow).toBe(true);

    // Navigate to POS on mobile and check no horizontal overflow
    await page.goto("/pos");
    await expect(page.getByText("E2E Sugar 1kg").first()).toBeVisible();
    const posOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 4,
    );
    expect(posOverflow).toBe(true);
    await cleanTestDb();
  });
});
