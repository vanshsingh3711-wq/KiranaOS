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

test.describe("KiranaOS Full Feature & Small-Action Verification", () => {
  test("Desktop Chrome: Exercises every feature & action across Quick Sell, Voice, Barcode, POS, Udhaar, Suppliers, Cashbook, GST, Multi-Store, RBAC & Language Toggle", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Desktop workflow runs in chromium project");
    test.setTimeout(180_000);
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // 1. Setup + Security / Camera-Mic Permissions-Policy Header Check
    const firstResp = await page.goto("/");
    expect(firstResp).not.toBeNull();
    const pp = firstResp!.headers()["permissions-policy"] ?? "";
    expect(pp).toContain("camera=(self)");
    expect(pp).toContain("microphone=(self)");
    expect(pp).toContain("geolocation=()");

    await page.locator("#businessName").fill("Patel Supermart");
    await page.locator("#storeName").fill("Patel Kirana Main");
    await page.locator("#ownerName").fill("Suresh Patel");
    await page.locator("#username").fill("suresh_owner");
    await page.locator("#password").fill("OwnerPass@123");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/$/);

    // 2. Language Toggle (EN -> HI -> MR -> EN) + Topbar / Sidebar Labels
    await page.getByRole("button", { name: "हिं", exact: true }).click();
    await expect(page.getByText("झटपट बिक्री").first()).toBeVisible();
    await page.getByRole("button", { name: "मर", exact: true }).click();
    await expect(page.getByText("झटपट विक्री").first()).toBeVisible();
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.getByText("Quick Sell").first()).toBeVisible();

    // 3. Settings Save (Phone + Shop UPI ID + WhatsApp Auto-Send) + Sign Out + Re-login (including wrong-password rejection)
    await page.goto("/settings");
    await page.locator("#store-phone").fill("9876501234");
    await page.locator("#store-upi-id").fill("patelsupermart@okicici");
    await page.locator("#auto-send-wa-bill").check();
    await page.locator("#auto-send-wa-receipt").check();
    await expect(page.getByText("WhatsApp Delivery Outbox")).toBeVisible();
    await page.getByRole("button", { name: /Save Settings/i }).click();
    await expect(page.getByText(/Store settings updated/i).first()).toBeVisible();
    await page.reload();
    await expect(page.locator("#store-phone")).toHaveValue("9876501234");
    await expect(page.locator("#store-upi-id")).toHaveValue("patelsupermart@okicici");
    await expect(page.locator("#auto-send-wa-bill")).toBeChecked();
    await expect(page.locator("#auto-send-wa-receipt")).toBeChecked();

    await page.getByRole("button", { name: /Sign Out/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.locator("#login-username").fill("suresh_owner");
    await page.locator("#login-password").fill("WrongPass123");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText(/Invalid/i).first()).toBeVisible();
    await page.locator("#login-password").fill("OwnerPass@123");
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/$/);

    // 4. Category, Product (with Barcode), Labels, Opening Stock, Supplier & Customer Setup
    await page.goto("/products/categories");
    await page.getByPlaceholder("e.g., Grains & Pulses").fill("Snacks & Dairy");
    await page.locator('button[type="submit"]').first().click();
    await expect(page.getByRole("cell", { name: "Snacks & Dairy", exact: true })).toBeVisible();

    await page.goto("/products/new");
    await page.getByPlaceholder("e.g., Toor Dal (Loose) or Parle-G Gold 100g").fill("Amul Gold Milk 1L");
    await page.getByPlaceholder("DAL-TOOR-01").fill("AMUL-1L");
    await page.locator("#prod-barcode").fill("8901234567890");
    await page.locator("#prod-buy").fill("58");
    await page.locator("#prod-mrp").fill("68");
    await page.locator("#prod-sell").fill("66");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /Amul Gold Milk 1L/ })).toBeVisible();

    await page.goto("/products/new");
    await page.getByPlaceholder("e.g., Toor Dal (Loose) or Parle-G Gold 100g").fill("Parle-G Biscuit");
    await page.getByPlaceholder("DAL-TOOR-01").fill("PARLE-10");
    await page.locator("#prod-buy").fill("8");
    await page.locator("#prod-mrp").fill("10");
    await page.locator("#prod-sell").fill("10");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /Parle-G Biscuit/ })).toBeVisible();

    // Loose product via Quick Setup preset ("Loose Weight (kg / g)")
    await page.goto("/products/new");
    await page.getByPlaceholder("e.g., Toor Dal (Loose) or Parle-G Gold 100g").fill("Toor Dal Loose");
    await page.getByPlaceholder("DAL-TOOR-01").fill("TOOR-LOOSE");
    await page.locator("#prod-aliases").fill("arhar dal, tur dal, तूर डाळ");
    await page.getByRole("button", { name: "Loose Weight (kg / g)", exact: true }).click();
    await page.locator("#prod-buy").fill("110");
    await page.locator("#prod-mrp").fill("150");
    await page.locator("#prod-sell").fill("140");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /Toor Dal Loose/ })).toBeVisible();

    await page.goto("/products/labels");
    await expect(page.locator("svg").first()).toBeVisible();

    await page.goto("/inventory");
    await page.getByRole("button", { name: /Opening Stock/i }).click();
    await page.locator("form select").first().selectOption({ label: "Amul Gold Milk 1L (AMUL-1L)" });
    await page.locator('form input[type="number"]').first().fill("30");
    await page.locator('form input[type="number"]').nth(1).fill("58");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /30\.000/ })).toBeVisible();

    await page.getByRole("button", { name: /Opening Stock/i }).click();
    await page.locator("form select").first().selectOption({ label: "Parle-G Biscuit (PARLE-10)" });
    await page.locator('form input[type="number"]').first().fill("50");
    await page.locator('form input[type="number"]').nth(1).fill("8");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /50\.000/ })).toBeVisible();

    await page.getByRole("button", { name: /Opening Stock/i }).click();
    await page.locator("form select").first().selectOption({ label: "Toor Dal Loose (TOOR-LOOSE)" });
    await expect(page.locator("form select").nth(1)).toContainText("Kilogram (kg)");
    await page.locator('form input[type="number"]').first().fill("50");
    await page.locator('form input[type="number"]').nth(1).fill("110");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByRole("cell", { name: /50000\.000/ })).toBeVisible();

    // Seed Customer & Supplier via authenticated API inside browser context
    await page.evaluate(async () => {
      await fetch("/api/v1/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          name: "Rahul Verma",
          phone: "9811122233",
          creditLimit: "500.00",
          openingBalance: "100.00",
        }),
      });
      await fetch("/api/v1/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          name: "Mahalaxmi Wholesale",
          phone: "9822233344",
        }),
      });
    });

    // 5. Open Cash Register on /cashbook
    await page.goto("/cashbook");
    await page.getByRole("button", { name: /Open Register/i }).click();
    await page.locator('form input[type="number"]').first().fill("1000.00");
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(/Register Open/i).first()).toBeVisible();

    // 6. QUICK SELL & ENTRY (/quick-entry) — Every Small Action!
    await page.goto("/quick-entry");
    await expect(page.getByRole("heading", { name: /Quick Sell & Entry/i })).toBeVisible();
    await expect(page.getByText("1-Tap Sell ON")).toBeVisible();

    // 6a. Qty Multiplier ×2 + 1-Tap Instant Sale + Floating 1-Tap Undo
    await page.getByRole("button", { name: "×2", exact: true }).click();
    await page.getByRole("button", { name: /Amul Gold Milk 1L ₹/ }).first().click();
    await expect(page.getByText("Saved · tap Undo if wrong")).toBeVisible();
    await expect(page.getByText(/2x Amul Gold Milk 1L \(CASH\)/).first()).toBeVisible();

    // Undo via floating button -> verifies Idempotency-Key fix & Cancelled status!
    await page.locator("div.fixed button", { hasText: "Undo" }).click();
    await expect(page.getByText(/Undo completed/i).first()).toBeVisible();
    await expect(page.getByText("Cancelled").first()).toBeVisible();

    // 6b. Cart Mode + UPI Toggle + +1/+5/-1 Steppers + Barcode Gun Input + Customer Attach + Save Bill
    await page.getByRole("button", { name: /1-Tap Sell: ON/i }).click();
    await expect(page.getByRole("button", { name: /Cart Mode/i })).toBeVisible();
    await page.getByRole("button", { name: "UPI", exact: true }).click();

    await page.getByRole("button", { name: /Parle-G Biscuit ₹/ }).first().click();
    await page.getByRole("button", { name: "+5", exact: true }).click();
    await page.getByRole("button", { name: "Scan Barcode", exact: true }).click();
    await expect(page.getByText("Scan with Barcode Gun or Type Number")).toBeVisible();
    await page.getByPlaceholder("Point scanner gun here or type number...").fill("8901234567890");
    await page.getByRole("button", { name: "Find Item", exact: true }).click();
    await expect(page.getByText(/2 item\(s\)/i).first()).toBeVisible();

    // Attach customer & hold bill, then resume & finish via sticky bottom checkout bar
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await page.getByRole("button", { name: /Rahul Verma/ }).first().click();
    await page.getByRole("button", { name: /^Hold Bill/i }).click();
    await expect(page.getByText("Held Bills (1)")).toBeVisible();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(page.getByText("Resumed Hold")).toBeVisible();
    await page.locator("div.fixed button", { hasText: "Save Bill" }).click();
    await expect(page.getByText(/Recorded successfully/i).first()).toBeVisible();
    await expect(page.getByText("Held Bills (1)")).toHaveCount(0);

    // 6c. Give Udhaar: Clarification check when NO customer -> Split Cash + Udhaar (₹20 bill: ₹10 Cash + ₹10 Khata)
    await page.getByRole("button", { name: /Give Udhaar/i }).click();
    await page.getByRole("button", { name: /Clear \(Rahul Verma\)/i }).click();
    await page.getByRole("button", { name: /Parle-G Biscuit ₹/ }).first().click();
    await page.getByRole("button", { name: "Save Bill", exact: true }).first().click();
    await expect(page.getByText(/Select the customer/i).first()).toBeVisible();

    await page.getByRole("button", { name: /Rahul Verma/ }).first().click();
    await page.getByRole("button", { name: /Parle-G Biscuit ₹/ }).first().click();
    await page.getByRole("button", { name: "Cash", exact: true }).click();
    await page.locator("#udhaar-paid-now").fill("10");
    await expect(page.getByText("Added to Khata: ₹10.00")).toBeVisible();
    await page.getByRole("button", { name: "Save Bill", exact: true }).first().click();
    await expect(page.getByText(/Split Udhaar: ₹10\.00 CASH \+ ₹10\.00 Khata/i).first()).toBeVisible();

    // 6d. Collect Udhaar: select customer card + ₹100 preset + Save, plus verify Undo on Repayment!
    await page.getByRole("button", { name: /Collect Udhaar/i }).click();
    await page.getByRole("button", { name: /9811122233/i }).first().click();
    await page.getByRole("button", { name: "₹100", exact: true }).click();
    await page.getByRole("button", { name: "Save Payment", exact: true }).first().click();
    await expect(page.locator("div.fixed", { hasText: /Repayment: Rahul Verma/i })).toBeVisible();
    await expect(page.locator("div.fixed button", { hasText: "Undo" })).toBeVisible();
    await page.locator("div.fixed button", { hasText: "Undo" }).click();
    await expect(page.getByText(/Undo completed/i).first()).toBeVisible();
    // Re-collect ₹100 so Rahul's remaining Udhaar returns to ₹10.00 for step 10
    await page.getByRole("button", { name: "₹100", exact: true }).click();
    await page.getByRole("button", { name: "Save Payment", exact: true }).first().click();
    await expect(page.locator("div.fixed", { hasText: /Repayment: Rahul Verma/i })).toBeVisible();

    // 6e. More Options -> Expense + Buy Stock + Fix Stock -> Saved List -> Save All (3)!
    await page.getByRole("button", { name: /More Options/i }).click();
    await page.getByRole("button", { name: /Shop Expense/i }).click();
    await page.getByRole("button", { name: "₹200", exact: true }).click();
    await page.getByRole("button", { name: /Add to List/i }).click();

    await page.getByRole("button", { name: /Buy Stock/i }).click();
    await page.getByRole("button", { name: /Parle-G Biscuit ₹/ }).first().click();
    await page.getByRole("button", { name: /Add to List/i }).click();

    await page.getByRole("button", { name: /Fix Stock/i }).click();
    await page.getByRole("button", { name: "+5", exact: true }).click();
    await page.getByRole("button", { name: /Add to List/i }).click();

    await expect(page.getByText("Saved List (3)")).toBeVisible();
    await page.getByRole("button", { name: /Save All \(3\)/i }).click();
    await expect(page.getByText(/Batch complete: 3 posted/i).first()).toBeVisible();

    // 6f. Unified Cash / UPI Sale: Keyword Search Loose Weight (Toor Dal 750g) + Packed Item (Parle-G) on ONE bill!
    await page.getByRole("button", { name: /Cash \/ UPI Sale/i }).click();
    await expect(page.getByRole("button", { name: /Weigh Loose/i })).toHaveCount(0);
    const searchBox = page.getByPlaceholder(/Search item, keyword/i);
    await searchBox.fill("arhar");
    const suggestionsBox = page.getByLabel("Search suggestions");
    await expect(suggestionsBox).toBeVisible();
    await suggestionsBox.getByRole("button", { name: /Toor Dal Loose/i }).click();
    await expect(searchBox).toHaveValue("");
    await expect(page.getByRole("button", { name: /Switch Loose Item/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Box 50 g", exact: true }).click();
    await page.getByRole("button", { name: "Clear", exact: true }).first().click();
    await page.getByRole("button", { name: "8", exact: true }).click();
    await page.getByRole("button", { name: "0", exact: true }).click();
    await page.getByRole("button", { name: "0", exact: true }).click();
    await expect(page.getByText("750 g").first()).toBeVisible();
    await expect(page.getByText("₹105.00").first()).toBeVisible();
    await page.getByRole("button", { name: /Add 750 g \(Toor Dal Loose\) to Bill/i }).click();
    // Add packed Parle-G Biscuit to the SAME bill list (2 items total: ₹105 + ₹10 = ₹115.00)
    await page.getByRole("button", { name: /Parle-G Biscuit ₹/ }).first().click();
    await expect(page.getByText(/2 item\(s\)/i).first()).toBeVisible();
    await expect(page.getByText("₹115.00").first()).toBeVisible();
    await page.locator("div.fixed button", { hasText: "Save Bill" }).click();
    await expect(page.getByText("Saved · tap Undo if wrong")).toBeVisible();
    await expect(page.getByText("Saved · tap Undo if wrong")).toHaveCount(0, { timeout: 7500 });

    // 7. SPEAK & BILL (/voice) — Read Query + Confirm Save + Undo Last!
    await page.goto("/voice");
    await expect(page.getByText("Speak to Enter (Voice)")).toBeVisible();
    await page.locator("form input").fill("Aaj kitni sale hui?");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await expect(page.getByText(/sale/i).nth(1)).toBeVisible();

    await page.locator("form input").fill("1 Amul Gold Milk cash mein");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await page.getByRole("button", { name: "Yes, Save It", exact: true }).click();
    await expect(page.getByRole("button", { name: "Undo Last", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Undo Last", exact: true }).click();
    await expect(page.getByRole("button", { name: "Undo Last", exact: true })).toHaveCount(0);

    // 8. POS Counter (/pos): Keyword suggestions below search box + Hold Bill -> Resume -> Complete & Check Receipt + PDF
    await page.goto("/pos");
    await page.getByPlaceholder(/Search product/i).fill("amul");
    await page.getByLabel("POS search suggestions").getByRole("button", { name: /Amul Gold Milk 1L/i }).click();
    await page.getByRole("button", { name: /Hold/i }).click();
    await expect(page.getByText(/Held Bills \(1\)/i)).toBeVisible();
    await page.getByText(/Held Bills \(1\)/i).click();
    await page.getByRole("button", { name: /Resume/i }).first().click();
    await page.getByRole("button", { name: /Collect/i }).click();
    await page.getByRole("button", { name: /Exact Cash/i }).click();
    await page.getByRole("button", { name: /Complete & Print/i }).click();
    await expect(page.getByText(/INV-/).first()).toBeVisible();

    const saleId = await page.evaluate(async () => {
      const res = await fetch("/api/v1/sales?pageSize=1");
      const json = await res.json();
      return json.data[0].id as string;
    });

    // 9. Export Checks (Invoice PDF, P&L PDF, XLSX, CSV, GST, 7/7 Reconciliation)
    const exportsCheck = await page.evaluate(async (id: string) => {
      const [invPdf, pnlPdf, xlsx, gst, recon] = await Promise.all([
        fetch(`/api/v1/sales/${id}/pdf`),
        fetch("/api/v1/reports/pnl/pdf?preset=today"),
        fetch("/api/v1/reports/sales/export?preset=today&format=xlsx"),
        fetch("/api/v1/reports/gst-summary?preset=today"),
        fetch("/api/v1/finance/reconciliation"),
      ]);
      const reconJson = await recon.json();
      return {
        invPdfStatus: invPdf.status,
        invPdfType: invPdf.headers.get("content-type"),
        pnlPdfStatus: pnlPdf.status,
        xlsxStatus: xlsx.status,
        gstStatus: gst.status,
        reconOk: reconJson.data?.ok,
        reconChecksCount: reconJson.data?.checks?.length,
      };
    }, saleId);

    expect(exportsCheck.invPdfStatus).toBe(200);
    expect(exportsCheck.invPdfType).toContain("application/pdf");
    expect(exportsCheck.pnlPdfStatus).toBe(200);
    expect(exportsCheck.xlsxStatus).toBe(200);
    expect(exportsCheck.gstStatus).toBe(200);
    expect(exportsCheck.reconOk).toBe(true);
    expect(exportsCheck.reconChecksCount).toBe(7);

    // 10. Customers & Digital Customer Passbook (/khata/[token]) + Reports Pages
    await page.goto("/customers");
    await expect(page.getByRole("cell", { name: "Rahul Verma" })).toBeVisible();
    await page.getByRole("link", { name: "Khata Ledger" }).first().click();
    await expect(page.getByText(/Customer Digital Passbook/i)).toBeVisible();
    const khataHref = await page.getByRole("link", { name: /Preview/i }).getAttribute("href");
    expect(khataHref).toMatch(/^\/khata\/.+/);

    // Verify Send Passbook dialog title, readable status, and zero horizontal overflow
    await page.getByRole("button", { name: /Send Passbook/i }).click();
    const passbookDialog = page.getByRole("dialog");
    await expect(passbookDialog.getByText("Send Digital Khata Passbook")).toBeVisible();
    await expect(passbookDialog.getByText("Ready to Send")).toBeVisible();
    const dialogNoOverflow = await passbookDialog.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 2,
    );
    expect(dialogNoOverflow).toBe(true);
    await passbookDialog.getByRole("button", { name: "Close" }).first().click();

    // Open customer self-service passbook -> verify last-4 lock -> unlock -> check itemized bills & UPI pay
    await page.goto(khataHref!);
    await expect(page.getByText(/Verify to View Your Passbook/i)).toBeVisible();
    await page.locator("#khata-last4").fill("2233");
    await page.getByRole("button", { name: /Open My Khata & Bills/i }).click();
    await expect(page.getByText("Customer Khata Passbook")).toBeVisible();
    await expect(page.getByRole("link", { name: /via UPI App/i })).toBeVisible();
    await expect(page.getByText("Items Purchased").first()).toBeVisible();

    await page.goto("/reports/gst");
    await expect(page.getByText(/GSTR-1/i).first()).toBeVisible();

    // Verify customer bill & Udhaar repayment auto-logged entries in Settings -> WhatsApp Delivery Outbox
    await page.goto("/settings");
    await expect(page.getByText("WhatsApp Delivery Outbox")).toBeVisible();
    await expect(page.getByText("Rahul Verma").first()).toBeVisible();
    await expect(page.getByText(/Bill Share|Payment Receipt/).first()).toBeVisible();

    // 11. Multi-Store Hub (/stores): Add Branch 2 + Transfer Stock + Switch Branch
    await page.goto("/stores");
    await page.getByRole("button", { name: /Add Branch Store/i }).click();
    await page.getByPlaceholder("Branch Name (e.g. Kothrud Extension) *").fill("Patel Kirana East");
    await page.getByPlaceholder("Branch Code (Optional)").fill("PATEL-EAST");
    await page.getByRole("button", { name: /Create Branch/i }).click();
    await expect(page.getByText("Patel Kirana East").first()).toBeVisible();

    await page.getByRole("button", { name: /Execute Stock Transfer/i }).click();
    await expect(page.getByText(/TRN-/i).first()).toBeVisible();
    await page.getByRole("button", { name: /Switch Here/i }).click();
    await expect(page.getByText(/Switched active branch to Patel Kirana East/i).first()).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test("Mobile Pixel 5: Quick Sell, POS Mobile Switcher, Bottom Nav, PWA Manifest & Overflow Checks", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chrome", "Mobile viewport check runs in mobile-chrome");
    await cleanTestDb();

    const baseUrl = testInfo.project.use.baseURL ?? "http://127.0.0.1:3005";
    const parsed = new URL(baseUrl);
    const hdrs = { origin: parsed.origin, host: parsed.host };

    // Verify PWA manifest & icon assets respond cleanly
    await page.goto("/login");
    const pwaCheck = await page.evaluate(async () => {
      const man = await fetch("/manifest.webmanifest");
      const manJson = await man.json();
      const icon192 = await fetch("/icons/icon-192.png");
      const sw = await fetch("/sw.js");
      return {
        manStatus: man.status,
        display: manJson.display,
        iconStatus: icon192.status,
        swStatus: sw.status,
      };
    });
    expect(pwaCheck.manStatus).toBe(200);
    expect(pwaCheck.display).toBe("standalone");
    expect(pwaCheck.iconStatus).toBe(200);
    expect(pwaCheck.swStatus).toBe(200);

    const onbRes = await page.request.post("/api/v1/onboarding/tenant", {
      headers: hdrs,
      data: {
        businessName: "Patel Mobile Kirana",
        storeName: "Patel Mobile Store",
        storeSlug: "patel-mobile-e2e",
        planCode: "CORE",
        ownerName: "Suresh Patel",
        username: "suresh_owner",
        password: "OwnerPass@123",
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
          data: { name: "Mobile Staples" },
        })
      ).json()
    ).data.id as string;

    const prodRes = await page.request.post("/api/v1/products", {
      headers: { ...hdrs, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Amul Gold Milk 1L",
        categoryId: catId,
        sku: "AMUL-1L",
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcs.id,
        saleToBaseFactor: 1,
        purchasePrice: "58.00",
        mrp: "66.00",
        sellingPrice: "66.00",
      },
    });
    const amulId = (await prodRes.json()).data.id as string;

    await page.request.post("/api/v1/inventory/opening-stock", {
      headers: { ...hdrs, "idempotency-key": crypto.randomUUID() },
      data: { productId: amulId, unitId: pcs.id, qty: "30", unitCost: "58.00" },
    });

    await page.request.post("/api/v1/customers", {
      headers: { ...hdrs, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Rahul Verma",
        phone: "9811122233",
        creditLimit: "500.00",
        openingBalance: "100.00",
      },
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);

    // Bottom MobileNav navigation check -> Quick Sell
    const mobileNav = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNav).toBeVisible();
    await mobileNav.getByRole("link", { name: /Quick Sell/i }).click();
    await expect(page).toHaveURL(/\/quick-entry/);
    await expect(page.getByRole("heading", { name: /Quick Sell & Entry/i })).toBeVisible();
    const qeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 4,
    );
    expect(qeOverflow).toBe(true);

    // Navigate via Bottom MobileNav -> Make Bill (/pos) & verify mobile Items / Bill switcher + sticky bar
    await mobileNav.getByRole("link", { name: /Make Bill/i }).click();
    await expect(page).toHaveURL(/\/pos/);
    await page.getByText("Amul Gold Milk 1L").first().click();
    await expect(page.getByRole("button", { name: /View Bill & Pay/i })).toBeVisible();
    await page.getByRole("button", { name: /View Bill & Pay/i }).click();
    await expect(page.getByRole("button", { name: /Collect/i })).toBeVisible();
    const posOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 4,
    );
    expect(posOverflow).toBe(true);

    // Navigate via Bottom MobileNav -> Customers & Udhaar (verify mobile cards + zero overflow)
    await mobileNav.getByRole("link", { name: /Customers/i }).click();
    await expect(page).toHaveURL(/\/customers/);
    await expect(page.getByText("Rahul Verma").first()).toBeVisible();
    for (const mobileRoute of ["/sales", "/suppliers", "/expenses", "/reports/gst", "/voice"]) {
      await page.goto(mobileRoute);
      const fitsWidth = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 4,
      );
      expect(fitsWidth, `${mobileRoute} overflowed mobile viewport`).toBe(true);
    }
    await expect(page.getByText("Speak to Enter (Voice)")).toBeVisible();
    await cleanTestDb();
  });
});
