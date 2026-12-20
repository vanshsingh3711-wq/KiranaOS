import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

if (!process.env.DATABASE_URL && existsSync(".env")) {
  process.loadEnvFile(".env");
}

const slugArg = process.argv.find((a) => a.startsWith("--slug="))?.slice("--slug=".length)?.trim();
const prisma = new PrismaClient();

async function recomputeOneStore(store) {
  const scope = { tenantId: store.businessId, storeId: store.id };
  const now = new Date();
  const windowDays = 30;
  const basketDays = 90;
  const cutoff30 = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const cutoff7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const cutoff90 = new Date(now.getTime() - basketDays * 24 * 60 * 60 * 1000);

  const [products, sales90, onlineOrders90, cfg] = await Promise.all([
    prisma.product.findMany({
      where: { storeId: scope.storeId, isActive: true },
      select: { id: true, categoryId: true },
    }),
    prisma.sale.findMany({
      where: {
        storeId: scope.storeId,
        status: { in: ["COMPLETED", "PARTIALLY_RETURNED"] },
        createdAt: { gte: cutoff90 },
      },
      select: {
        id: true,
        customerId: true,
        createdAt: true,
        items: {
          select: {
            productId: true,
            baseQty: true,
            returnedBaseQty: true,
            lineTotal: true,
          },
        },
      },
    }),
    prisma.onlineOrder.findMany({
      where: {
        storeId: scope.storeId,
        orderStatus: "DELIVERED",
        saleId: null,
        deliveredAt: { gte: cutoff90 },
      },
      select: {
        id: true,
        customerAccountId: true,
        deliveredAt: true,
        items: {
          select: {
            productId: true,
            orderedBaseQty: true,
            actualBaseQty: true,
            lineTotal: true,
          },
        },
      },
    }),
    prisma.recommendationConfig.findUnique({ where: { storeId: scope.storeId } }),
  ]);

  const catByProd = new Map(products.map((p) => [p.id, p.categoryId]));
  const stats = new Map();
  const baskets = [];

  const ensureStat = (pid) => {
    let s = stats.get(pid);
    if (!s) {
      s = {
        orders30: 0,
        recent7d: 0,
        prev21d: 0,
        units30: 0,
        rev30: 0,
        customers: new Set(),
      };
      stats.set(pid, s);
    }
    return s;
  };

  for (const s of sales90) {
    const pidSet = new Set();
    const in30 = s.createdAt >= cutoff30;
    const in7 = s.createdAt >= cutoff7;
    for (const item of s.items) {
      const netQty = Number(item.baseQty.toString()) - Number(item.returnedBaseQty.toString());
      if (netQty <= 0) continue;
      pidSet.add(item.productId);
      if (in30) {
        const st = ensureStat(item.productId);
        st.orders30 += 1;
        if (in7) st.recent7d += 1;
        else st.prev21d += 1;
        st.units30 += netQty;
        st.rev30 += Number(item.lineTotal.toString());
        if (s.customerId) st.customers.add(`pos:${s.customerId}`);
      }
    }
    if (pidSet.size > 0) baskets.push(Array.from(pidSet));
  }

  for (const o of onlineOrders90) {
    const pidSet = new Set();
    const ts = o.deliveredAt ?? now;
    const in30 = ts >= cutoff30;
    const in7 = ts >= cutoff7;
    for (const item of o.items) {
      const qty = Number((item.actualBaseQty ?? item.orderedBaseQty).toString());
      if (qty <= 0) continue;
      pidSet.add(item.productId);
      if (in30) {
        const st = ensureStat(item.productId);
        st.orders30 += 1;
        if (in7) st.recent7d += 1;
        else st.prev21d += 1;
        st.units30 += qty;
        st.rev30 += Number(item.lineTotal.toString());
        if (o.customerAccountId) st.customers.add(`onl:${o.customerAccountId}`);
      }
    }
    if (pidSet.size > 0) baskets.push(Array.from(pidSet));
  }

  // Compute Popularity rows
  const entries = Array.from(stats.entries()).filter(([, v]) => v.orders30 > 0);
  const maxOrd = Math.max(1, ...entries.map(([, v]) => v.orders30));
  const maxUnits = Math.max(1, ...entries.map(([, v]) => v.units30));
  const maxCust = Math.max(1, ...entries.map(([, v]) => v.customers.size));

  const scoredPop = entries.map(([productId, v]) => {
    const bestSellerScore =
      0.5 * (v.orders30 / maxOrd) +
      0.3 * (v.customers.size / maxCust) +
      0.2 * (v.units30 / maxUnits);
    const weeklyBase = Math.max(0.5, v.prev21d / 3);
    const trendingRaw = v.recent7d >= 2 ? v.recent7d / weeklyBase : 0;
    return {
      productId,
      categoryId: catByProd.get(productId) ?? null,
      orderCount: v.orders30,
      unitsSoldBase: v.units30,
      uniqueCustomers: v.customers.size,
      revenue: v.rev30,
      recent7dOrders: v.recent7d,
      prev21dOrders: v.prev21d,
      bestSellerScore: Number(Math.min(1, bestSellerScore).toFixed(4)),
      trendingScore: Number(Math.min(1, trendingRaw / 3).toFixed(4)),
    };
  });

  scoredPop.sort((a, b) => b.bestSellerScore - a.bestSellerScore || a.productId.localeCompare(b.productId));
  const catRankMap = new Map();

  await prisma.$transaction(async (tx) => {
    await tx.productPopularity.deleteMany({ where: { storeId: scope.storeId, windowDays } });
    if (scoredPop.length > 0) {
      await tx.productPopularity.createMany({
        data: scoredPop.map((row, idx) => {
          const cKey = row.categoryId ?? "none";
          const cRank = (catRankMap.get(cKey) ?? 0) + 1;
          catRankMap.set(cKey, cRank);
          return {
            tenantId: scope.tenantId,
            storeId: scope.storeId,
            productId: row.productId,
            windowDays,
            completedOrderCount: row.orderCount,
            uniqueCustomerCount: row.uniqueCustomers,
            totalUnitsSold: row.unitsSoldBase.toFixed(3),
            recent7dOrders: row.recent7dOrders,
            prior21dWeeklyAvg: (row.prev21dOrders / 3).toFixed(3),
            weightedRevenue: row.revenue.toFixed(2),
            bestSellerScore: row.bestSellerScore.toFixed(4),
            trendingScore: row.trendingScore.toFixed(4),
            storeRank: idx + 1,
            categoryRank: cRank,
          };
        }),
      });
    }

    // Compute Co-Purchase Pairs
    const minPairCount = cfg?.minPairCount ?? 2;
    const minSupport = cfg ? Number(cfg.minSupport.toString()) : 0.02;
    const minConfidence = cfg ? Number(cfg.minConfidence.toString()) : 0.15;
    const minLift = cfg ? Number(cfg.minLift.toString()) : 1.1;

    const totalBaskets = baskets.length;
    const prodCounts = new Map();
    const pairCounts = new Map();

    for (const basket of baskets) {
      for (const a of basket) prodCounts.set(a, (prodCounts.get(a) ?? 0) + 1);
      for (let i = 0; i < basket.length; i++) {
        for (let j = i + 1; j < basket.length; j++) {
          const [a, b] = basket[i] < basket[j] ? [basket[i], basket[j]] : [basket[j], basket[i]];
          const key = `${a}::${b}`;
          pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
        }
      }
    }

    const coRows = [];
    if (totalBaskets > 0) {
      for (const [key, pairCount] of pairCounts.entries()) {
        if (pairCount < minPairCount) continue;
        const [a, b] = key.split("::");
        const countA = prodCounts.get(a) ?? 1;
        const countB = prodCounts.get(b) ?? 1;
        const support = pairCount / totalBaskets;
        if (support < minSupport) continue;

        for (const [src, tgt, srcCnt, tgtCnt] of [
          [a, b, countA, countB],
          [b, a, countB, countA],
        ]) {
          const confidence = pairCount / srcCnt;
          const lift = support / ((srcCnt / totalBaskets) * (tgtCnt / totalBaskets));
          if (confidence < minConfidence || lift < minLift) continue;
          const composite = Math.min(1, 0.45 * confidence + 0.35 * Math.min(1, lift / 4) + 0.2 * Math.min(1, support * 5));
          coRows.push({
            tenantId: scope.tenantId,
            storeId: scope.storeId,
            sourceProductId: src,
            targetProductId: tgt,
            windowDays: basketDays,
            pairCount,
            sourceOrderCount: srcCnt,
            targetOrderCount: tgtCnt,
            totalBaskets,
            support: support.toFixed(6),
            confidence: confidence.toFixed(6),
            lift: lift.toFixed(4),
            compositeScore: composite.toFixed(4),
          });
        }
      }
    }

    await tx.productCoPurchase.deleteMany({ where: { storeId: scope.storeId, windowDays: basketDays } });
    if (coRows.length > 0) {
      await tx.productCoPurchase.createMany({ data: coRows });
    }

    await tx.recommendationConfig.upsert({
      where: { storeId: scope.storeId },
      create: { tenantId: scope.tenantId, storeId: scope.storeId, lastComputedAt: now },
      update: { lastComputedAt: now },
    });

    console.log(
      JSON.stringify({
        store: store.slug,
        popularityCount: scoredPop.length,
        basketsScanned: totalBaskets,
        coPurchaseEdges: coRows.length,
      }),
    );
  });
}

async function main() {
  const stores = await prisma.store.findMany({
    where: {
      isActive: true,
      storefrontEnabled: true,
      ...(slugArg ? { slug: slugArg } : {}),
    },
    select: { id: true, businessId: true, slug: true },
  });
  for (const store of stores) {
    await recomputeOneStore(store);
  }
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
