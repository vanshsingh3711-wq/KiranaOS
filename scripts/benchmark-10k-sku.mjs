import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (!testDbUrl || !testDbUrl.includes("_test")) {
  console.error("ERROR: DATABASE_URL_TEST containing '_test' is required for 10k SKU benchmark.");
  process.exit(1);
}

const prisma = new PrismaClient({
  datasources: { db: { url: testDbUrl } },
});

async function main() {
  const startAll = performance.now();
  const bizId = randomUUID();
  const storeId = randomUUID();
  const catId = randomUUID();
  const unitId = randomUUID();

  try {
    await prisma.business.create({
      data: { id: bizId, name: "Benchmark Kirana Co" },
    });
    await prisma.store.create({
      data: { id: storeId, businessId: bizId, name: "Benchmark Mart", code: `BENCH-${bizId.slice(0, 6)}` },
    });
    await prisma.unitOfMeasure.create({
      data: {
        id: unitId,
        storeId,
        code: "pkt",
        name: "Packet",
        symbol: "pkt",
        isDiscrete: true,
      },
    });
    await prisma.category.create({
      data: { id: catId, storeId, name: "Bench Staples", slug: "bench-staples" },
    });

    // Seed 10,000 SKUs in fast chunks
    const totalSkus = 10_000;
    const chunkSize = 1000;
    const brands = ["Aashirvaad", "Tata", "Fortune", "Amul", "Parle", "Britannia", "Haldiram"];

    for (let offset = 0; offset < totalSkus; offset += chunkSize) {
      const batch = [];
      for (let i = 0; i < chunkSize; i++) {
        const idx = offset + i;
        const brand = brands[idx % brands.length];
        batch.push({
          id: randomUUID(),
          storeId,
          categoryId: catId,
          name: `${brand} Kirana Item ${String(idx).padStart(5, "0")}`,
          brand,
          searchAliases: `alias${idx}, item${idx}`,
          sku: `BENCH-${String(idx).padStart(5, "0")}`,
          barcode: `8901000${String(idx).padStart(5, "0")}`,
          baseUnitId: unitId,
          defaultPurchaseUnitId: unitId,
          defaultSaleUnitId: unitId,
          purchasePrice: "50.00",
          mrp: "65.00",
          sellingPrice: "60.00",
          gstRate: "5.00",
        });
      }
      await prisma.product.createMany({ data: batch });
    }

    await prisma.$executeRawUnsafe(`ANALYZE "Product";`);

    // 1. Run EXPLAIN ANALYZE on POS trigram ILIKE search
    const searchPlan = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT id, name, sku, barcode, "sellingPrice"
       FROM "Product"
       WHERE "storeId" = $1::uuid AND "isActive" = true
         AND ("name" ILIKE '%08432%' OR "sku" ILIKE '%08432%' OR "barcode" ILIKE '%08432%')
       LIMIT 20;`,
      storeId,
    );

    const t1 = performance.now();
    const ilikeRows = await prisma.product.findMany({
      where: {
        storeId,
        isActive: true,
        OR: [
          { name: { contains: "08432", mode: "insensitive" } },
          { sku: { contains: "08432", mode: "insensitive" } },
          { barcode: { contains: "08432", mode: "insensitive" } },
        ],
      },
      take: 20,
    });
    const ilikeMs = performance.now() - t1;

    const t2 = performance.now();
    const exactBarcodeRows = await prisma.product.findMany({
      where: { storeId, isActive: true, barcode: "890100009999" },
      take: 5,
    });
    const barcodeMs = performance.now() - t2;

    // 2. SaaS Multi-Tenant Storefront Catalog & Online Order Queue Index Verification
    const onlineExplain = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT p.id, p.name, p."sellingPrice", p."isLoose", b."onHandQty", b."reservedQty"
       FROM "Product" p
       LEFT JOIN "InventoryBalance" b ON b."productId" = p.id
       WHERE p."tenantId" = $1::uuid AND p."storeId" = $2::uuid
         AND p."isActive" = true AND p."onlineVisible" = true
       ORDER BY p."name" ASC
       LIMIT 24;`,
      bizId,
      storeId,
    );

    const t3 = performance.now();
    const storefrontRows = await prisma.product.findMany({
      where: {
        tenantId: bizId,
        storeId,
        isActive: true,
        onlineVisible: true,
      },
      include: { inventoryBalance: true },
      orderBy: { name: "asc" },
      take: 24,
    });
    const storefrontMs = performance.now() - t3;

    const ordersExplain = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT id, "orderNumber", "orderStatus", "grandTotal"
       FROM "OnlineOrder"
       WHERE "tenantId" = $1::uuid AND "storeId" = $2::uuid AND "orderStatus" = 'PENDING'
       ORDER BY "createdAt" DESC
       LIMIT 25;`,
      bizId,
      storeId,
    );

    const reservationExplain = await prisma.$queryRawUnsafe(
      `EXPLAIN ANALYZE
       SELECT id, "orderId", "productId"
       FROM "InventoryReservation"
       WHERE "status" = 'ACTIVE' AND "expiresAt" < now()
       LIMIT 50;`,
    );

    console.log(JSON.stringify({
      seededSkus: totalSkus,
      ilikeMatchCount: ilikeRows.length,
      ilikeQueryMs: Number(ilikeMs.toFixed(2)),
      barcodeMatchCount: exactBarcodeRows.length,
      barcodeQueryMs: Number(barcodeMs.toFixed(2)),
      storefrontPageCount: storefrontRows.length,
      storefrontQueryMs: Number(storefrontMs.toFixed(2)),
      totalElapsedMs: Number((performance.now() - startAll).toFixed(2)),
      explainSummary: {
        posTrigram: searchPlan.slice(-2),
        storefrontCatalog: onlineExplain.slice(-2),
        onlineOrdersQueue: ordersExplain.slice(-2),
        reservationExpiry: reservationExplain.slice(-2),
      },
    }, null, 2));

    if (ilikeRows.length !== 1 || exactBarcodeRows.length !== 1) {
      throw new Error("Expected exact single SKU match on 10k-SKU dataset");
    }
    if (ilikeMs >= 200 || barcodeMs >= 200 || storefrontMs >= 200) {
      throw new Error(
        `10k-SKU benchmark exceeded 200ms threshold: ilike=${ilikeMs.toFixed(2)}ms, barcode=${barcodeMs.toFixed(2)}ms, storefront=${storefrontMs.toFixed(2)}ms`,
      );
    }
  } finally {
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
