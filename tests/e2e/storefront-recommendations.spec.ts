import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { cleanTestDb } from "./clean-test-db";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  throw new Error("DATABASE_URL_TEST containing '_test' is required for Playwright E2E tests");
}
process.env.DATABASE_URL = testDbUrl;

async function seedStoreWithRecommendations(
  request: import("@playwright/test").APIRequestContext,
  slug: string,
) {
  const originHeaders = {
    origin: "http://127.0.0.1:3005",
    host: "127.0.0.1:3005",
  };

  const shopRes = await request.post("/api/v1/onboarding/tenant", {
    headers: originHeaders,
    data: {
      businessName: "Rec Engine Test Traders",
      storeName: "Smart Kirana Mart",
      storeSlug: slug,
      planCode: "CORE_ONLINE",
      phone: "9876543210",
      address: "18 MG Road, Pune",
      ownerName: "Owner Test",
      username: "owner",
      password: "Password@123",
    },
  });
  expect(shopRes.status()).toBe(201);
  const shopJson = (await shopRes.json()).data as {
    store: { id: string; slug: string };
    tenant: { id: string };
    user: { id: string };
  };

  const units = (await (await request.get("/api/v1/units")).json()).data as Array<{
    id: string;
    code: string;
  }>;
  const pcs = units.find((u) => u.code === "pcs")!;

  const mkCat = async (name: string) =>
    (
      await (
        await request.post("/api/v1/categories", {
          headers: originHeaders,
          data: { name },
        })
      ).json()
    ).data.id as string;

  const saltCat = await mkCat("Salt");
  const bakeryCat = await mkCat("Bakery");
  const dairyCat = await mkCat("Dairy");

  const mkProd = async (
    name: string,
    sku: string,
    categoryId: string,
    brand: string,
    price: string,
  ) => {
    const res = await request.post("/api/v1/products", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        name,
        sku,
        brand,
        categoryId,
        baseUnitId: pcs.id,
        defaultPurchaseUnitId: pcs.id,
        purchaseToBaseFactor: 1,
        defaultSaleUnitId: pcs.id,
        saleToBaseFactor: 1,
        purchasePrice: "10.00",
        mrp: "120.00",
        sellingPrice: price,
        onlineVisible: true,
      },
    });
    expect(res.status()).toBe(201);
    const id = (await res.json()).data.id as string;

    const stockRes = await request.post("/api/v1/inventory/opening-stock", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: { productId: id, unitId: pcs.id, qty: "30", unitCost: "10.00" },
    });
    expect(stockRes.status()).toBe(201);
    return { id, name, sellingPrice: price };
  };

  const tataSalt = await mkProd("Tata Salt Iodized 1kg", "TATA-S-1", saltCat, "Tata", "28.00");
  const aashirvaadSalt = await mkProd(
    "Aashirvaad Salt Iodized 1kg",
    "AASH-S-1",
    saltCat,
    "Aashirvaad",
    "26.00",
  );
  const bread = await mkProd("Britannia Bread 400g", "BRIT-B-4", bakeryCat, "Britannia", "45.00");
  const butter = await mkProd("Amul Butter 100g", "AMUL-BT-1", dairyCat, "Amul", "58.00");
  const jam = await mkProd("Kissan Mixed Fruit Jam 200g", "KISS-J-2", bakeryCat, "Kissan", "80.00");

  // Record real completed POS sales (Bread+Butter+Jam x3, Bread+Butter x1, unrelated Salt x3)
  const recordSale = async (items: Array<{ id: string; sellingPrice: string }>) => {
    const total = items.reduce((sum, i) => sum + Number(i.sellingPrice), 0).toFixed(2);
    const res = await request.post("/api/v1/sales", {
      headers: { ...originHeaders, "idempotency-key": crypto.randomUUID() },
      data: {
        action: "COMPLETE",
        items: items.map((i) => ({ productId: i.id, unitId: pcs.id, unitQty: "1" })),
        payments: [{ paymentMethod: "CASH", amount: total }],
      },
    });
    expect(res.status()).toBe(201);
  };

  await recordSale([bread, butter, jam]);
  await recordSale([bread, butter, jam]);
  await recordSale([bread, butter, jam]);
  await recordSale([bread, butter]);
  await recordSale([tataSalt]);
  await recordSale([aashirvaadSalt]);
  await recordSale([tataSalt]);

  const { recomputeStoreRecommendations } = await import(
    "@/modules/recommendations/compute-jobs.service"
  );
  await recomputeStoreRecommendations({
    tenantId: shopJson.tenant.id,
    storeId: shopJson.store.id,
  });

  return { slug, tataSalt, aashirvaadSalt, bread, butter, jam };
}

test.describe("Recommendation Engine Phase 6 — Customer Storefront E2E", () => {
  test("Desktop Chrome: Home, PDP, Cart live refresh, Search Related Products & graceful 500 resilience", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Desktop check runs in chromium");
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const seeded = await seedStoreWithRecommendations(page.request, "smart-kirana-rec");

    // 1. Home page carousels
    await page.goto(`/store/${seeded.slug}`);
    await expect(page.getByTestId("rec-carousel-PERSONALIZED")).toBeVisible();
    await expect(page.getByTestId("rec-carousel-POPULAR_IN_STORE")).toBeVisible();

    // 2. PDP: Similar Products (Salt -> Aashirvaad Salt, excluding source Tata Salt)
    await page.goto(`/store/${seeded.slug}/products/${seeded.tataSalt.id}`);
    const simCarousel = page.getByTestId("rec-carousel-SIMILAR_PRODUCTS");
    await expect(simCarousel).toBeVisible();
    await expect(simCarousel.getByText("Aashirvaad Salt Iodized 1kg")).toBeVisible();
    await expect(simCarousel.getByText("Tata Salt Iodized 1kg")).toHaveCount(0);

    // 3. PDP: Frequently Bought Together (Bread -> Butter & Jam)
    await page.goto(`/store/${seeded.slug}/products/${seeded.bread.id}`);
    const fbtCarousel = page.getByTestId("rec-carousel-FREQUENTLY_BOUGHT_TOGETHER");
    await expect(fbtCarousel).toBeVisible();
    await expect(fbtCarousel.getByText("Amul Butter 100g")).toBeVisible();
    await expect(fbtCarousel.getByText("Kissan Mixed Fruit Jam 200g")).toBeVisible();

    // Add Bread to cart from PDP and visit Cart
    await page.getByRole("button", { name: /Add to Cart/i }).click();
    await expect(page.getByText("Added to cart", { exact: true })).toBeVisible();

    await page.goto(`/store/${seeded.slug}/cart`);
    const basketCarousel = page.getByTestId("rec-carousel-COMPLETE_YOUR_BASKET");
    await expect(basketCarousel).toBeVisible();
    await expect(basketCarousel.getByText("Amul Butter 100g")).toBeVisible();
    await expect(basketCarousel.getByText("Britannia Bread 400g")).toHaveCount(0);

    // Click Add on Amul Butter inside Complete Your Basket -> updates cart & refreshes carousel
    await basketCarousel
      .locator("div", { hasText: "Amul Butter 100g" })
      .getByRole("button", { name: "Add" })
      .first()
      .click();

    await expect(page.getByRole("heading", { name: /Your Cart \(2\)/ })).toBeVisible();
    await expect(basketCarousel.getByText("Amul Butter 100g")).toHaveCount(0);
    await expect(basketCarousel.getByText("Kissan Mixed Fruit Jam 200g")).toBeVisible();

    // 4. Search page: Related Products section
    await page.goto(`/store/${seeded.slug}/search?q=salt`);
    await expect(page.getByText("Related Products")).toBeVisible();

    // 5. Failure resilience: recommendation API returns 500 -> storefront still works normally
    await page.route("**/api/public/store/*/recommendations*", (route) =>
      route.fulfill({ status: 500, body: JSON.stringify({ ok: false }) }),
    );
    await page.goto(`/store/${seeded.slug}`);
    await expect(page.getByText("Smart Kirana Mart").first()).toBeVisible();
    await expect(page.getByText("Tata Salt Iodized 1kg").first()).toBeVisible();
    await expect(page.getByTestId("rec-carousel-POPULAR_IN_STORE")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    await cleanTestDb();
  });

  test("Mobile (360px): Storefront carousels render with zero horizontal overflow", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "mobile-chrome", "Mobile check runs in mobile-chrome");
    await cleanTestDb();

    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.setViewportSize({ width: 360, height: 740 });

    const seeded = await seedStoreWithRecommendations(page.request, "smart-kirana-mob");

    await page.goto(`/store/${seeded.slug}`);
    await expect(page.getByTestId("rec-carousel-POPULAR_IN_STORE")).toBeVisible();
    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(homeOverflow).toBe(false);

    await page.goto(`/store/${seeded.slug}/products/${seeded.bread.id}`);
    await expect(page.getByTestId("rec-carousel-FREQUENTLY_BOUGHT_TOGETHER")).toBeVisible();
    const pdpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(pdpOverflow).toBe(false);

    await page.getByRole("button", { name: /Add to Cart/i }).click();
    await expect(page.getByText("Added to cart", { exact: true })).toBeVisible();
    await page.goto(`/store/${seeded.slug}/cart`);
    await expect(page.getByTestId("rec-carousel-COMPLETE_YOUR_BASKET")).toBeVisible();
    const cartOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(cartOverflow).toBe(false);

    expect(pageErrors).toEqual([]);
    await cleanTestDb();
  });
});
