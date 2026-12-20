import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  console.error("ERROR: DATABASE_URL_TEST containing '_test' is required.");
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

function extractExecMs(planRows) {
  for (const row of planRows) {
    const line = row["QUERY PLAN"] ?? "";
    const match = line.match(/Execution Time:\s*([\d.]+)\s*ms/i);
    if (match) return Number(match[1]);
  }
  return -1;
}

async function main() {
  const bizId = randomUUID();
  const storeId = randomUUID();
  const catId = randomUUID();
  const unitId = randomUUID();

  try {
    await prisma.business.create({
      data: { id: bizId, name: "Rec Bench Biz", slug: `rec-bench-${bizId.slice(0, 8)}` },
    });
    await prisma.store.create({
      data: {
        id: storeId,
        businessId: bizId,
        name: "Rec Bench Store",
        code: `RB-${bizId.slice(0, 6)}`,
        slug: `rec-bench-store-${bizId.slice(0, 8)}`,
        storefrontEnabled: true,
        onlineOrderingEnabled: true,
      },
    });
    await prisma.unitOfMeasure.create({
      data: { id: unitId, tenantId: bizId, storeId, code: "pcs", name: "Piece", symbol: "pcs", isDiscrete: true },
    });
    await prisma.category.create({
      data: { id: catId, tenantId: bizId, storeId, name: "Staples", slug: "staples" },
    });

    // Seed 10,000 SKUs
    const totalSkus = 10_000;
    const productIds = [];
    for (let offset = 0; offset < totalSkus; offset += 1000) {
      const batch = [];
      for (let i = 0; i < 1000; i++) {
        const idx = offset + i;
        const id = randomUUID();
        productIds.push(id);
        batch.push({
          id,
          tenantId: bizId,
          storeId,
          categoryId: catId,
          name: `Bench Item ${String(idx).padStart(5, "0")}`,
          sku: `RB-${String(idx).padStart(5, "0")}`,
          baseUnitId: unitId,
          defaultPurchaseUnitId: unitId,
          defaultSaleUnitId: unitId,
          purchasePrice: "40.00",
          mrp: "60.00",
          sellingPrice: "55.00",
          onlineVisible: true,
          isActive: true,
        });
      }
      await prisma.product.createMany({ data: batch });
    }

    const anchorId = productIds[0];
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    // Seed 5,000 ProductRecommendation rows, 2,000 ProductPopularity rows, 2,000 ProductCoPurchase rows, 5,000 impressions
    const simRows = [];
    for (let i = 1; i <= 5000; i++) {
      simRows.push({
        tenantId: bizId,
        storeId,
        sourceProductId: productIds[Math.floor((i - 1) / 25)],
        targetProductId: productIds[i],
        recommendationType: "SIMILAR_PRODUCTS",
        score: (0.95 - (i % 25) * 0.02).toFixed(4),
        algorithm: "content_similarity_v1",
        reasonCode: "SAME_CAT",
        position: ((i - 1) % 25) + 1,
        expiresAt,
      });
    }
    await prisma.productRecommendation.createMany({ data: simRows });

    const popRows = [];
    for (let i = 0; i < 2000; i++) {
      popRows.push({
        tenantId: bizId,
        storeId,
        productId: productIds[i],
        windowDays: 30,
        completedOrderCount: 100 - (i % 90),
        uniqueCustomerCount: 20,
        totalUnitsSold: String(200 - (i % 150)),
        recent7dOrders: i % 5 === 0 ? 4 : 1,
        prior21dWeeklyAvg: "1.000",
        weightedRevenue: String((100 - (i % 90)) * 55),
        bestSellerScore: Math.max(0.01, 1 - i / 2500).toFixed(4),
        trendingScore: Math.max(0.01, 1 - (i % 100) / 100).toFixed(4),
        storeRank: i + 1,
        categoryRank: i + 1,
      });
    }
    await prisma.productPopularity.createMany({ data: popRows });

    const coRows = [];
    for (let i = 1; i <= 2000; i++) {
      const src = productIds[Math.floor((i - 1) / 20)];
      const tgt = productIds[i];
      if (src === tgt) continue;
      coRows.push({
        tenantId: bizId,
        storeId,
        sourceProductId: src,
        targetProductId: tgt,
        windowDays: 90,
        pairCount: 5 + (i % 20),
        sourceOrderCount: 50,
        targetOrderCount: 40,
        totalBaskets: 500,
        support: "0.040000",
        confidence: "0.350000",
        lift: "2.1000",
        compositeScore: (0.9 - (i % 20) * 0.03).toFixed(4),
      });
    }
    await prisma.productCoPurchase.createMany({ data: coRows });

    const impGroup = randomUUID();
    const impRows = [];
    for (let i = 0; i < 5000; i++) {
      impRows.push({
        tenantId: bizId,
        storeId,
        impressionGroupId: impGroup,
        recommendationType: i % 2 === 0 ? "POPULAR_IN_STORE" : "SIMILAR_PRODUCTS",
        algorithm: "popularity_30d_v1",
        reasonCode: "BEST_SELLER",
        productId: productIds[i % 500],
        position: (i % 8) + 1,
        anonVisitorId: `vis-${i % 400}`,
      });
    }
    await prisma.recommendationImpression.createMany({ data: impRows });

    await prisma.$executeRawUnsafe(
      `ANALYZE "Product", "ProductRecommendation", "ProductPopularity", "ProductCoPurchase", "RecommendationImpression";`,
    );

    const similarPlan = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT "targetProductId", score, "reasonCode"
       FROM "ProductRecommendation"
       WHERE "storeId" = $1::uuid AND "sourceProductId" = $2::uuid
         AND "recommendationType" = 'SIMILAR_PRODUCTS' AND "expiresAt" > now()
       ORDER BY score DESC
       LIMIT 12;`,
      storeId,
      anchorId,
    );

    const popularPlan = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT "productId", "bestSellerScore", "storeRank"
       FROM "ProductPopularity"
       WHERE "storeId" = $1::uuid AND "windowDays" = 30
       ORDER BY "bestSellerScore" DESC
       LIMIT 12;`,
      storeId,
    );

    const coPurchasePlan = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT "targetProductId", "compositeScore", "pairCount", confidence, lift
       FROM "ProductCoPurchase"
       WHERE "storeId" = $1::uuid AND "sourceProductId" = $2::uuid
       ORDER BY "compositeScore" DESC
       LIMIT 12;`,
      storeId,
      anchorId,
    );

    const analyticsPlan = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT "recommendationType", COUNT(*)::int AS cnt
       FROM "RecommendationImpression"
       WHERE "storeId" = $1::uuid AND "shownAt" >= now() - interval '30 days'
       GROUP BY "recommendationType";`,
      storeId,
    );

    const metrics = {
      ok: true,
      skus: totalSkus,
      similarCacheMs: extractExecMs(similarPlan),
      popularCacheMs: extractExecMs(popularPlan),
      coPurchaseCacheMs: extractExecMs(coPurchasePlan),
      analyticsRollupMs: extractExecMs(analyticsPlan),
    };
    console.log(JSON.stringify(metrics, null, 2));

    for (const [k, v] of Object.entries(metrics)) {
      if (k.endsWith("Ms") && (v < 0 || v > 50)) {
        throw new Error(`Benchmark SLA exceeded: ${k} = ${v}ms (> 50ms)`);
      }
    }
  } finally {
    await prisma.recommendationImpression.deleteMany({ where: { storeId } });
    await prisma.productCoPurchase.deleteMany({ where: { storeId } });
    await prisma.productPopularity.deleteMany({ where: { storeId } });
    await prisma.productRecommendation.deleteMany({ where: { storeId } });
    await prisma.product.deleteMany({ where: { storeId } });
    await prisma.category.deleteMany({ where: { storeId } });
    await prisma.unitOfMeasure.deleteMany({ where: { storeId } });
    await prisma.store.deleteMany({ where: { id: storeId } });
    await prisma.business.deleteMany({ where: { id: bizId } });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
