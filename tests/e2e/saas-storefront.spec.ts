import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { cleanTestDb } from "./clean-test-db";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

async function seedTwoOnlineStoresViaApi(request: import("@playwright/test").APIRequestContext) {
  const originHeaders = {
    origin: "http://127.0.0.1:3005",
    host: "127.0.0.1:3005",
  };

  // Shop A via /api/v1/onboarding/tenant
  const shopARes = await request.post("/api/v1/onboarding/tenant", {
    headers: originHeaders,
    data: {
      businessName: "Ganesh Fresh Traders",
      storeName: "Ganesh Fresh Mart",
      storeSlug: "ganesh-fresh-mart",
      planCode: "CORE_ONLINE",
      phone: "9876543210",
      address: "12 Station Road, Pune",
      ownerName: "Ganesh Owner",
      username: "owner",
      password: "Password@123",
    },
  });
  expect(shopARes.status()).toBe(201);

  const unitsA = (await (await request.get("/api/v1/units")).json()).data as Array<{
    id: string;
    code: string;
  }>;
  const gA = unitsA.find((u) => u.code === "g")!;
  const kgA = unitsA.find((u) => u.code === "kg")!;
  const pcsA = unitsA.find((u) => u.code === "pcs")!;

  const catA = (
    await (
      await request.post("/api/v1/categories", {
        headers: originHeaders,
        data: { name: "Staples & Dal" },
      })
    ).json()
  ).data.id as string;

  const looseProdRes = await request.post("/api/v1/products", {
    headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
    data: {
      name: "Toor Dal Loose",
      searchAliases: "arhar dal, yellow dal",
      categoryId: catA,
      sku: "DAL-001",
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
      onlineDescription: "Clean unpolished farm toor dal",
    },
  });
  const looseProdId = (await looseProdRes.json()).data.id as string;

  await request.post("/api/v1/inventory/opening-stock", {
    headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
    data: { productId: looseProdId, unitId: kgA.id, qty: "20", unitCost: "100.00" },
  });

  await request.post("/api/v1/products", {
    headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
    data: {
      name: "Good Day Biscuit",
      categoryId: catA,
      sku: "BISC-001",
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

  // Shop B via /api/v1/onboarding/tenant
  const shopBRes = await request.post("/api/v1/onboarding/tenant", {
    headers: originHeaders,
    data: {
      businessName: "Laxmi Mart Group",
      storeName: "Laxmi Super Mart",
      storeSlug: "laxmi-super-mart",
      planCode: "CORE_ONLINE",
      ownerName: "Laxmi Owner",
      username: "owner",
      password: "Password@123",
    },
  });
  expect(shopBRes.status()).toBe(201);

  const unitsB = (await (await request.get("/api/v1/units")).json()).data as Array<{
    id: string;
    code: string;
  }>;
  const pcsB = unitsB.find((u) => u.code === "pcs")!;
  const catB = (
    await (
      await request.post("/api/v1/categories", {
        headers: originHeaders,
        data: { name: "Laxmi Dairy" },
      })
    ).json()
  ).data.id as string;

  await request.post("/api/v1/products", {
    headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
    data: {
      name: "Laxmi Secret Butter",
      categoryId: catB,
      sku: "LAXMI-99",
      baseUnitId: pcsB.id,
      defaultPurchaseUnitId: pcsB.id,
      purchaseToBaseFactor: 1,
      defaultSaleUnitId: pcsB.id,
      saleToBaseFactor: 1,
      purchasePrice: "40.00",
      mrp: "55.00",
      sellingPrice: "52.00",
      onlineVisible: true,
    },
  });

  return { looseProdId };
}

test.describe("Phase 4 Customer Storefront PWA E2E (Desktop & Mobile 360px)", () => {
  test("Desktop Chrome: Browse, search aliases, preview loose weight pricing, and verify multi-tenant storefront isolation", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Desktop check runs in chromium");
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const { looseProdId } = await seedTwoOnlineStoresViaApi(page.request);

    await page.goto("/store/ganesh-fresh-mart");
    await expect(page.getByText("Ganesh Fresh Mart").first()).toBeVisible();
    await expect(page.getByText("Toor Dal Loose")).toBeVisible();
    await expect(page.getByText("Good Day Biscuit")).toBeVisible();
    await expect(page.getByText("Laxmi Secret Butter")).toHaveCount(0);

    // Clicking 500 g preset on Toor Dal card switches price from ₹35.00 (250g) to ₹70.00
    await expect(page.getByText("₹35.00")).toBeVisible();
    await page.getByRole("button", { name: "500 g" }).click();
    await expect(page.getByText("₹70.00")).toBeVisible();

    // Hinglish alias search ("arhar") filters cleanly
    await page.getByPlaceholder("Search atta, dal, chawal, oil, milk, biscuits...").fill("arhar");
    await expect(page.getByText("Toor Dal Loose")).toBeVisible();
    await expect(page.getByText("Good Day Biscuit")).toHaveCount(0);

    // Open Product Detail page
    await page.goto(`/store/ganesh-fresh-mart/products/${looseProdId}`);
    await expect(page.getByRole("heading", { name: "Toor Dal Loose" })).toBeVisible();
    await expect(page.getByText("Clean unpolished farm toor dal")).toBeVisible();
    await expect(page.getByText("750 g · ₹105.00")).toBeVisible();

    // Cross-tenant Shop B product URL works on Shop B only
    await page.goto("/store/laxmi-super-mart");
    await expect(page.getByText("Laxmi Super Mart").first()).toBeVisible();
    await expect(page.getByText("Laxmi Secret Butter")).toBeVisible();
    await expect(page.getByText("Toor Dal Loose")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    await cleanTestDb();
  });

  test("Mobile (360px): Storefront home and product detail render cleanly with zero horizontal overflow", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chrome", "Mobile check runs in mobile-chrome");
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 360, height: 740 });

    const { looseProdId } = await seedTwoOnlineStoresViaApi(page.request);

    await page.goto("/store/ganesh-fresh-mart");
    await expect(page.getByText("Ganesh Fresh Mart").first()).toBeVisible();
    await expect(page.getByText("Toor Dal Loose")).toBeVisible();

    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(homeOverflow).toBe(false);

    await page.goto(`/store/ganesh-fresh-mart/products/${looseProdId}`);
    await expect(page.getByRole("heading", { name: "Toor Dal Loose" })).toBeVisible();

    const detailOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(detailOverflow).toBe(false);

    expect(pageErrors).toEqual([]);
    await cleanTestDb();
  });
});
