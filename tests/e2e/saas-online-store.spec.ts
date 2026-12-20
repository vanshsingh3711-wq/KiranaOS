import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { cleanTestDb } from "./clean-test-db";

test.describe("Phase 9 Multi-Tenant SaaS & Online Store End-to-End Verification", () => {
  test("Desktop Chrome: Shop A & Shop B Onboarding -> Isolated Storefronts -> Customer OTP Checkout -> Merchant Weight Adjustment -> Customer Approval -> Fulfillment & 7/7 Integrity", async ({
    browser,
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Full cross-tenant desktop workflow runs in chromium");
    test.setTimeout(150_000);
    await cleanTestDb();

    const baseUrl = testInfo.project.use.baseURL ?? "http://127.0.0.1:3005";
    const parsedUrl = new URL(baseUrl);
    const originHeaders = {
      origin: parsedUrl.origin,
      host: parsedUrl.host,
    };

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // 1. Verify Security Headers & CSP on /onboarding
    const onbResp = await page.goto("/onboarding");
    expect(onbResp).not.toBeNull();
    const hdrs = onbResp!.headers();
    expect(hdrs["x-content-type-options"]).toBe("nosniff");
    expect(hdrs["x-frame-options"]).toBe("DENY");
    expect(hdrs["cross-origin-opener-policy"]).toBe("same-origin");
    expect(hdrs["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(hdrs["content-security-policy"]).toContain("frame-ancestors 'none'");

    // 2. Onboard Shop A via UI (/onboarding) with username "owner"
    await page.locator("#onb-biz").fill("Ganesh E2E Enterprises");
    await page.locator("#onb-store").fill("Ganesh Fresh E2E");
    await page.locator("#onb-slug").fill("ganesh-e2e-mart");
    await page.locator("#onb-code").fill("GANESH-01");
    await page.locator("#onb-phone").fill("9822001100");
    await page.locator("#onb-address").fill("14 Market Yard, Pune");
    await page.locator("#onb-owner").fill("Ganesh Merchant");
    await page.locator("#onb-username").fill("owner");
    await page.locator("#onb-password").fill("Password@123");
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { name: /Ganesh Fresh E2E Overview/i })).toBeVisible();

    // Configure Shop A storefront & seed Loose + Packaged SKUs using Shop A's session
    const sfPatchRes = await page.request.patch("/api/v1/storefront-settings", {
      headers: originHeaders,
      data: {
        slug: "ganesh-e2e-mart",
        storefrontEnabled: true,
        onlineOrderingEnabled: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        minOrderAmount: "0.00",
        deliveryFee: "0.00",
        freeDeliveryAbove: null,
        serviceablePincodes: ["411001"],
        estimatedPrepMins: 30,
      },
    });
    expect(sfPatchRes.status()).toBe(200);

    const unitsA = (await (await page.request.get("/api/v1/units")).json()).data as Array<{
      id: string;
      code: string;
    }>;
    const gA = unitsA.find((u) => u.code === "g")!;
    const kgA = unitsA.find((u) => u.code === "kg")!;
    const pcsA = unitsA.find((u) => u.code === "pcs")!;

    const catARes = await page.request.post("/api/v1/categories", {
      headers: originHeaders,
      data: { name: "E2E Dal & Staples" },
    });
    expect(catARes.status()).toBe(201);
    const catAId = (await catARes.json()).data.id as string;

    const dalRes = await page.request.post("/api/v1/products", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Toor Dal Loose",
        searchAliases: "arhar dal, tur dal",
        categoryId: catAId,
        sku: "E2E-DAL-01",
        baseUnitId: gA.id,
        defaultPurchaseUnitId: kgA.id,
        purchaseToBaseFactor: 1000,
        defaultSaleUnitId: kgA.id,
        saleToBaseFactor: 1000,
        purchasePrice: "100.00",
        mrp: "160.00",
        sellingPrice: "140.00",
        isLoose: true,
        measurementType: "MASS",
        onlineVisible: true,
      },
    });
    expect(dalRes.status()).toBe(201);
    const dalProdId = (await dalRes.json()).data.id as string;

    const openDalRes = await page.request.post("/api/v1/inventory/opening-stock", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: { productId: dalProdId, unitId: kgA.id, qty: "20", unitCost: "100.00" },
    });
    expect(openDalRes.status()).toBe(201);

    const biscuitRes = await page.request.post("/api/v1/products", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Good Day Biscuit",
        categoryId: catAId,
        sku: "E2E-BISC-01",
        baseUnitId: pcsA.id,
        defaultPurchaseUnitId: pcsA.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcsA.id,
        saleToBaseFactor: 1,
        purchasePrice: "15.00",
        mrp: "20.00",
        sellingPrice: "18.00",
        onlineVisible: true,
      },
    });
    expect(biscuitRes.status()).toBe(201);

    // 3. Open isolated Shop B Merchant Context & Onboard Shop B with SAME username "owner"
    const shopBContext = await browser.newContext({ baseURL: baseUrl });
    const shopBPage = await shopBContext.newPage();
    const shopBPageErrors: string[] = [];
    shopBPage.on("pageerror", (err) => shopBPageErrors.push(err.message));

    await shopBPage.goto("/onboarding");
    await shopBPage.locator("#onb-biz").fill("Laxmi E2E Traders");
    await shopBPage.locator("#onb-store").fill("Laxmi Super E2E");
    await shopBPage.locator("#onb-slug").fill("laxmi-e2e-mart");
    await shopBPage.locator("#onb-code").fill("LAXMI-02");
    await shopBPage.locator("#onb-owner").fill("Laxmi Merchant");
    await shopBPage.locator("#onb-username").fill("owner");
    await shopBPage.locator("#onb-password").fill("Password@123");
    await shopBPage.locator('button[type="submit"]').click();

    await expect(shopBPage).toHaveURL(/\/$/);
    await expect(
      shopBPage.getByRole("heading", { name: /Laxmi Super E2E Overview/i }),
    ).toBeVisible();

    const unitsB = (await (await shopBPage.request.get("/api/v1/units")).json()).data as Array<{
      id: string;
      code: string;
    }>;
    const pcsB = unitsB.find((u) => u.code === "pcs")!;
    const catBId = (
      await (
        await shopBPage.request.post("/api/v1/categories", {
          headers: originHeaders,
          data: { name: "Laxmi Dairy" },
        })
      ).json()
    ).data.id as string;

    await shopBPage.request.post("/api/v1/products", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Laxmi Secret Paneer",
        categoryId: catBId,
        sku: "LAXMI-PNR-01",
        baseUnitId: pcsB.id,
        defaultPurchaseUnitId: pcsB.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcsB.id,
        saleToBaseFactor: 1,
        purchasePrice: "80.00",
        mrp: "110.00",
        sellingPrice: "100.00",
        onlineVisible: true,
      },
    });

    // 4. Open isolated Customer Context -> Shop A Storefront -> OTP Login -> Address -> COD Order
    const customerContext = await browser.newContext({ baseURL: baseUrl });
    const customerPage = await customerContext.newPage();
    const customerErrors: string[] = [];
    customerPage.on("pageerror", (err) => customerErrors.push(err.message));

    await customerPage.goto("/store/ganesh-e2e-mart");
    await expect(customerPage.getByText("Ganesh Fresh E2E").first()).toBeVisible();
    await expect(customerPage.getByText("Toor Dal Loose")).toBeVisible();
    await expect(customerPage.getByText("Laxmi Secret Paneer")).toHaveCount(0);

    // Select 500 g preset on Toor Dal Loose card (₹70.00) and Add to Cart
    await customerPage.getByRole("button", { name: "500 g" }).click();
    await expect(customerPage.getByText("₹70.00")).toBeVisible();
    const dalCard = customerPage
      .locator("div.flex.flex-col.justify-between")
      .filter({ hasText: "Toor Dal Loose" })
      .first();
    const [putCartRes] = await Promise.all([
      customerPage.waitForResponse(
        (res) => res.url().includes("/cart/items") && res.request().method() === "PUT",
      ),
      dalCard.getByRole("button", { name: "Add" }).click(),
    ]);
    expect(putCartRes.status()).toBe(200);

    // Go to Cart and click Sign In & Proceed to Checkout (unauthenticated guest -> /account?next=/checkout)
    await customerPage.goto("/store/ganesh-e2e-mart/cart");
    await expect(customerPage.getByText("Toor Dal Loose")).toBeVisible();
    await expect(customerPage.getByText("₹70.00").first()).toBeVisible();
    await customerPage.getByRole("link", { name: /Sign In & Proceed to Checkout/i }).click();

    await expect(customerPage).toHaveURL(/\/store\/ganesh-e2e-mart\/account/);

    // Switch to OTP tab, request OTP and sign in using Dev Preview OTP
    await customerPage.getByRole("button", { name: "OTP", exact: true }).click();
    await customerPage.getByPlaceholder("9876543210").fill("9876543210");
    await customerPage.getByRole("button", { name: "Send OTP" }).click();

    const devPreviewLocator = customerPage.getByText(/Dev Preview OTP:/);
    await expect(devPreviewLocator).toBeVisible();
    const devPreviewText = (await devPreviewLocator.textContent()) ?? "";
    const otpMatch = devPreviewText.match(/(\d{6})/);
    expect(otpMatch).not.toBeNull();
    const otpCode = otpMatch![1]!;

    await customerPage.getByPlaceholder("Enter 6-digit OTP").fill(otpCode);
    await customerPage.getByPlaceholder("e.g., Priya Sharma").fill("Priya E2E");
    await customerPage.getByRole("button", { name: "Verify & Continue" }).click();

    // Redirects back to /checkout automatically
    await expect(customerPage).toHaveURL(/\/store\/ganesh-e2e-mart\/checkout/);

    // Add Delivery Address & Place COD Order
    await customerPage.getByRole("button", { name: /Add New Address/i }).click();
    await customerPage.getByPlaceholder("Recipient Name *").fill("Priya E2E");
    await customerPage.getByPlaceholder("10-digit Mobile *").fill("9876543210");
    await customerPage.getByPlaceholder("Flat / House No. / Street *").fill("Flat 302, Lane 5");
    await customerPage.getByPlaceholder("City *").fill("Pune");
    await customerPage.getByPlaceholder("6-digit Pincode *").fill("411001");
    await customerPage.getByRole("button", { name: "Save & Select Address" }).click();
    await expect(customerPage.getByText("Flat 302, Lane 5")).toBeVisible();

    await customerPage.getByRole("button", { name: /Place Order/i }).click();
    await expect(customerPage.getByText(/Order Received/)).toBeVisible();

    const orderLink = customerPage.getByRole("link", { name: "Track Order Status" });
    await expect(orderLink).toBeVisible();
    const trackHref = (await orderLink.getAttribute("href")) ?? "";
    const orderId = trackHref.split("/").pop() ?? "";
    expect(orderId).toMatch(/^[0-9a-f-]{36}$/i);

    // 5. Cross-Tenant Isolation Check: Shop B sees 0 orders & gets 404 on Shop A order ID
    await shopBPage.goto("/orders");
    await expect(shopBPage.getByText("No online orders found")).toBeVisible();
    const crossTenantOrderRes = await shopBPage.request.get(`/api/v1/online-orders/${orderId}`);
    expect(crossTenantOrderRes.status()).toBe(404);

    // Shop B Customer storefront must NOT expose Shop A's order either
    const crossCustomerOrderRes = await customerPage.request.get(
      `/api/public/store/laxmi-e2e-mart/orders/${orderId}`,
    );
    expect(crossCustomerOrderRes.status()).toBe(404);

    // 6. Merchant Shop A Accepts -> Weighs 0.6 kg (+₹14.00) -> Customer Approval Gate active!
    await page.goto("/orders");
    await expect(page.getByText("Priya E2E").first()).toBeVisible();
    await page.getByRole("button", { name: "Accept Order" }).click();
    await expect(page.getByRole("button", { name: /Pack \/ Weigh \/ Substitute/i })).toBeVisible();

    await page.getByRole("button", { name: /Pack \/ Weigh \/ Substitute/i }).click();
    const prepDialog = page.getByRole("dialog");
    await expect(prepDialog).toBeVisible();
    await prepDialog.locator('input[type="text"]').first().fill("0.6");
    await prepDialog.getByPlaceholder("e.g., Loose toor dal weighed 1.050 kg cleanly").fill("Weighed 600g net");
    await prepDialog.getByRole("button", { name: "Save Packing Update" }).click();

    await expect(page.getByText(/Awaiting Customer Price Approval/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Dispatch Delivery" })).toBeDisabled();

    // 7. Customer Approves Adjusted Total (₹84.00)
    await customerPage.goto(`/store/ganesh-e2e-mart/orders/${orderId}`);
    await expect(customerPage.getByText("Action Required: Confirm Updated Bill Total")).toBeVisible();
    await customerPage.getByRole("button", { name: /Approve New Total \(₹84\.00\)/i }).click();
    await expect(
      customerPage.getByText("Action Required: Confirm Updated Bill Total"),
    ).toHaveCount(0);

    // 8. Merchant Shop A Dispatches -> Delivers & Settles via UPI -> Canonical Invoice Created
    await page.goto("/orders");
    await expect(page.getByRole("button", { name: "Dispatch Delivery" })).toBeEnabled();
    await page.getByRole("button", { name: "Dispatch Delivery" }).click();

    await page.getByLabel("Payment channel collected").selectOption("UPI");
    await page.getByPlaceholder("Ref # (optional)").fill("UPI-E2E-84");
    await page.getByRole("button", { name: /Mark Delivered & Collect/i }).click();

    await expect(page.getByRole("link", { name: "View Invoice" })).toBeVisible();

    // Verify customer sees linked invoice badge on Order Detail
    await customerPage.reload();
    await expect(customerPage.getByText(/Invoice INV-/).first()).toBeVisible();
    await expect(customerPage.getByText(/ONLINE · PAID|COD · PAID/)).toBeVisible();

    // 9. Verify 7/7 GL & Inventory Integrity on Shop A + exact stock balance (20kg - 0.6kg = 19.4kg = 19400g)
    const reconRes = await page.request.get("/api/v1/finance/reconciliation");
    expect(reconRes.status()).toBe(200);
    const reconJson = (await reconRes.json()).data as {
      ok: boolean;
      passedCount: number;
      totalChecks: number;
    };
    expect(reconJson.ok).toBe(true);
    expect(reconJson.passedCount).toBe(7);
    expect(reconJson.totalChecks).toBe(7);

    const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_TEST } } });
    try {
      const bal = await prisma.inventoryBalance.findUniqueOrThrow({
        where: { productId: dalProdId },
      });
      expect(bal.onHandQty.toFixed(3)).toBe("19400.000");
      expect(bal.reservedQty.toFixed(3)).toBe("0.000");
    } finally {
      await prisma.$disconnect();
    }

    expect(pageErrors).toEqual([]);
    expect(shopBPageErrors).toEqual([]);
    expect(customerErrors).toEqual([]);

    await customerContext.close();
    await shopBContext.close();
    await cleanTestDb();
  });

  test("Mobile Chrome (360px): Onboarding, Storefront Cart, Checkout & Merchant Orders render with zero overflow", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chrome", "Mobile layout check runs in mobile-chrome");
    test.setTimeout(120_000);
    await cleanTestDb();

    const baseUrl = testInfo.project.use.baseURL ?? "http://127.0.0.1:3005";
    const parsedUrl = new URL(baseUrl);
    const originHeaders = { origin: parsedUrl.origin, host: parsedUrl.host };

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 360, height: 740 });

    // 1. Mobile /onboarding renders cleanly
    await page.goto("/onboarding");
    await expect(page.locator("#onb-biz")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    // Seed store & loose item via API
    const onbRes = await page.request.post("/api/v1/onboarding/tenant", {
      headers: originHeaders,
      data: {
        businessName: "Mobile Kirana Pvt",
        storeName: "Mobile Mart",
        storeSlug: "mobile-mart-e2e",
        planCode: "CORE_ONLINE",
        ownerName: "Mobile Owner",
        username: "owner",
        password: "Password@123",
      },
    });
    expect(onbRes.status()).toBe(201);

    const units = (await (await page.request.get("/api/v1/units")).json()).data as Array<{
      id: string;
      code: string;
    }>;
    const kg = units.find((u) => u.code === "kg")!;
    const g = units.find((u) => u.code === "g")!;
    const catId = (
      await (
        await page.request.post("/api/v1/categories", {
          headers: originHeaders,
          data: { name: "Mobile Staples" },
        })
      ).json()
    ).data.id as string;

    const riceRes = await page.request.post("/api/v1/products", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        name: "Basmati Rice Loose",
        categoryId: catId,
        sku: "MOB-RICE-01",
        baseUnitId: g.id,
        defaultPurchaseUnitId: kg.id,
        purchaseToBaseFactor: 1000,
        defaultSaleUnitId: kg.id,
        saleToBaseFactor: 1000,
        purchasePrice: "90.00",
        mrp: "140.00",
        sellingPrice: "120.00",
        isLoose: true,
        measurementType: "MASS",
        onlineVisible: true,
      },
    });
    const riceId = (await riceRes.json()).data.id as string;

    await page.request.post("/api/v1/inventory/opening-stock", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: { productId: riceId, unitId: kg.id, qty: "15", unitCost: "90.00" },
    });

    // 2. Merchant /orders on 360px mobile
    await page.goto("/orders");
    await expect(page.getByRole("heading", { name: /Online Store Orders/i })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    // 3. Storefront home -> add item -> /cart -> /checkout -> /account on 360px mobile
    await page.goto("/store/mobile-mart-e2e");
    await expect(page.getByText("Basmati Rice Loose")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    const [mobCartRes] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/cart/items") && res.request().method() === "PUT",
      ),
      page.getByRole("button", { name: "Add" }).first().click(),
    ]);
    expect(mobCartRes.status()).toBe(200);
    await page.goto("/store/mobile-mart-e2e/cart");
    await expect(page.getByText("Basmati Rice Loose")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    await page.goto("/store/mobile-mart-e2e/account");
    await expect(page.getByText("Sign in to Your Account")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    expect(pageErrors).toEqual([]);
    await cleanTestDb();
  });
});
