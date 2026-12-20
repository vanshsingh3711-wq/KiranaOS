import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

if (!process.env.DATABASE_URL && existsSync(".env")) {
  process.loadEnvFile(".env");
}

// Ordered from parent tables to leaf tables (reverse order used for safe TRUNCATE/DELETE)
const TABLE_ORDER = [
  "Business",
  "Store",
  "User",
  "TenantSettings",
  "Subscription",
  "FeatureEntitlement",
  "UserMembership",
  "StoreMembership",
  "Session",
  "LoginHistory",
  "Account",
  "ExpenseCategory",
  "UnitOfMeasure",
  "SequenceCounter",
  "Category",
  "Product",
  "ProductUnit",
  "Supplier",
  "Customer",
  "CustomerAccount",
  "OtpChallenge",
  "CustomerSession",
  "CustomerAddress",
  "CustomerStoreLink",
  "CashRegisterSession",
  "PurchaseOrder",
  "PurchaseOrderItem",
  "Purchase",
  "PurchaseItem",
  "PurchaseReturn",
  "PurchaseReturnItem",
  "SupplierPayment",
  "SupplierLedgerEntry",
  "InventoryBalance",
  "InventoryBatch",
  "StockMovement",
  "StockCountSession",
  "StockCountItem",
  "Sale",
  "SalesReturn",
  "SaleItem",
  "SalePayment",
  "SalesReturnItem",
  "OnlineCart",
  "OnlineCartItem",
  "OnlineOrder",
  "OnlineOrderItem",
  "OnlineOrderEvent",
  "OnlineOrderPayment",
  "InventoryReservation",
  "CustomerPayment",
  "CustomerLedgerEntry",
  "Expense",
  "OwnerTransaction",
  "CashbookEntry",
  "JournalEntry",
  "JournalLine",
  "AuditLog",
  "WhatsAppOutbox",
  "VoiceCommandLog",
  "StoreTransfer",
  "StoreTransferItem",
  "RecommendationConfig",
  "MerchantRecommendationRule",
  "ProductRelation",
  "ProductPopularity",
  "ProductCoPurchase",
  "ProductRecommendation",
  "ProductEvent",
  "RecommendationImpression",
  "CustomerProductInteraction",
  "CustomerRecommendationProfile",
  "IdempotencyRecord",
];

function getDelegate(prisma, tableName) {
  const key = tableName.charAt(0).toLowerCase() + tableName.slice(1);
  return prisma[key];
}

async function createBackup(dbUrl, outPath) {
  process.env.DATABASE_URL = dbUrl;
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const tables = {};
    for (const table of TABLE_ORDER) {
      const delegate = getDelegate(prisma, table);
      tables[table] = await delegate.findMany();
    }
    const payload = {
      version: 1,
      createdAt: new Date().toISOString(),
      tables,
    };
    const jsonString = JSON.stringify(payload);
    const sha256 = createHash("sha256").update(jsonString, "utf8").digest("hex");
    const envelope = JSON.stringify({ sha256, payload });
    const compressed = gzipSync(Buffer.from(envelope, "utf8"));

    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, compressed);
    console.log(
      JSON.stringify({ ok: true, mode: "portable-snapshot", outPath, sha256, bytes: compressed.length }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function restoreBackup(dbUrl, inPath) {
  process.env.DATABASE_URL = dbUrl;
  const rawCompressed = readFileSync(inPath);
  const envelope = JSON.parse(gunzipSync(rawCompressed).toString("utf8"));
  const expectedHash = createHash("sha256")
    .update(JSON.stringify(envelope.payload), "utf8")
    .digest("hex");
  if (expectedHash !== envelope.sha256) {
    throw new Error(`Backup checksum mismatch: expected ${envelope.sha256}, got ${expectedHash}`);
  }

  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    await prisma.$transaction(async (tx) => {
      // Clear nullable self-referential link before wiping
      await tx.sale.updateMany({ data: { exchangeForReturnId: null } });
      await tx.category.updateMany({ data: { parentId: null } });

      for (const table of [...TABLE_ORDER].reverse()) {
        await getDelegate(tx, table).deleteMany({});
      }

      const tables = envelope.payload.tables;
      // Restore without nullable forward links first, then patch links if needed
      const saleExchangeLinks = [];
      for (const table of TABLE_ORDER) {
        const rows = tables[table] ?? [];
        if (rows.length === 0) continue;

        if (table === "UserMembership") {
          // Clear trigger-generated placeholder memberships from User inserts so exact UUIDs restore cleanly
          await tx.storeMembership.deleteMany({});
          await tx.userMembership.deleteMany({});
          await tx.userMembership.createMany({ data: rows });
        } else if (table === "Category") {
          // Insert category tree level-by-level to preserve multi-depth parent references
          const insertedIds = new Set();
          let pending = [...rows];
          while (pending.length > 0) {
            const batch = pending.filter((r) => !r.parentId || insertedIds.has(r.parentId));
            if (batch.length === 0) {
              await tx.category.createMany({ data: pending });
              break;
            }
            await tx.category.createMany({ data: batch });
            for (const row of batch) insertedIds.add(row.id);
            pending = pending.filter((r) => !insertedIds.has(r.id));
          }
        } else if (table === "Sale") {
          const cleanSales = rows.map((s) => {
            if (s.exchangeForReturnId) {
              saleExchangeLinks.push({ id: s.id, exchangeForReturnId: s.exchangeForReturnId });
            }
            return { ...s, exchangeForReturnId: null };
          });
          await tx.sale.createMany({ data: cleanSales });
        } else if (table === "SalesReturn") {
          // Insert Sales after inserting exchangeForReturnId=null; note SalesReturn references Sale!
          // Handled via adjusted order if SalesReturn comes after Sale — keep SalesReturn after Sale!
          await getDelegate(tx, table).createMany({ data: rows });
        } else {
          await getDelegate(tx, table).createMany({ data: rows });
        }
      }

      for (const link of saleExchangeLinks) {
        await tx.sale.update({
          where: { id: link.id },
          data: { exchangeForReturnId: link.exchangeForReturnId },
        });
      }
    });

    console.log(JSON.stringify({ ok: true, mode: "portable-restore", inPath, verifiedChecksum: true }));
  } finally {
    await prisma.$disconnect();
  }
}

const [, , command, filePath, explicitDbUrl] = process.argv;
if (!command || !filePath) {
  console.error("Usage: node scripts/portable-db-snapshot.mjs <backup|restore> <file> [dbUrl]");
  process.exit(1);
}

const dbUrl = explicitDbUrl || process.env.DATABASE_URL;
if (!dbUrl) {
  console.error("ERROR: DATABASE_URL is required.");
  process.exit(1);
}

if (command === "backup") {
  createBackup(dbUrl, filePath).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else if (command === "restore") {
  restoreBackup(dbUrl, filePath).catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  console.error(`Unknown command "${command}"`);
  process.exit(1);
}
