# KiranaOS Multi-Tenant & Online Store — Database Migration Plan

## 1. Objective

Evolve the existing single-installation PostgreSQL schema (`15` existing migrations in `prisma/migrations/`) into a strictly isolated multi-tenant SaaS + Online Store schema **without data loss, destructive resets, or breaking existing financial/inventory invariants**.

---

## 2. Existing Schema Classification

### 2.1 Existing Tables Requiring Direct `tenantId` (`businessId`) Backfill
All 32 existing operational tables currently scope by `storeId` (or `businessId` in `Store` and `StoreTransfer`):

| Category | Tables | Existing Scope | Target Scope |
| :--- | :--- | :--- | :--- |
| **Root & Auth** | `Store`, `StoreTransfer` | `businessId` | `tenantId` (FK -> `Business.id` / Tenant) |
| **Users & Sessions** | `User`, `Session`, `LoginHistory` | `storeId` (`LoginHistory.storeId` nullable) | `tenantId` (nullable on failed unknown-tenant `LoginHistory`) + `UserMembership` / `StoreMembership` |
| **Catalog & Units** | `Category`, `UnitOfMeasure`, `Product`, `ProductUnit` | `storeId` | `tenantId`, `storeId` |
| **Inventory & Counts** | `InventoryBalance`, `InventoryBatch`, `StockMovement`, `StockCountSession` | `storeId` | `tenantId`, `storeId` |
| **Accounting & Audit** | `Account`, `JournalEntry`, `SequenceCounter`, `AuditLog`, `IdempotencyRecord` | `storeId` | `tenantId`, `storeId` |
| **Purchases & Suppliers** | `Supplier`, `SupplierLedgerEntry`, `PurchaseOrder`, `Purchase`, `PurchaseReturn`, `SupplierPayment` | `storeId` | `tenantId`, `storeId` |
| **Sales & Customers** | `Customer`, `CustomerLedgerEntry`, `CustomerPayment`, `Sale`, `SalesReturn` | `storeId` | `tenantId`, `storeId` |
| **Cashbook, Expenses & Comms** | `ExpenseCategory`, `Expense`, `OwnerTransaction`, `CashRegisterSession`, `CashbookEntry`, `WhatsAppOutbox`, `VoiceCommandLog` | `storeId` | `tenantId`, `storeId` |

### 2.2 Child Line Tables Requiring Direct `tenantId` + `storeId` (For RLS & Defense-in-Depth)
Currently relying only on parent FKs:
- `StockCountItem` (from `StockCountSession`)
- `JournalLine` (from `JournalEntry`)
- `PurchaseOrderItem` (from `PurchaseOrder`), `PurchaseItem` (from `Purchase`), `PurchaseReturnItem` (from `PurchaseReturn`)
- `SaleItem` (from `Sale`), `SalePayment` (from `Sale`), `SalesReturnItem` (from `SalesReturn`)
- `StoreTransferItem` (`tenantId` from `StoreTransfer`)

Adding denormalized `tenantId` (and `storeId` for store-owned lines) enables flat single-table PostgreSQL RLS policies without expensive recursive `EXISTS` subqueries on every line query.

---

## 3. New SaaS & Online Store Entities (Additive Only)

1. **Tenant Extensions on `Business`:**
   - Add `slug` (`VARCHAR(80)` unique), `status` (`ACTIVE | SUSPENDED`), `planCode` (`CORE | CORE_ONLINE`), `ownerEmail`, `ownerPhone`.
2. **Membership & SaaS Config:**
   - `UserMembership` (`id`, `tenantId`, `userId`, `role`, `isActive`, `isDefault`, `@@unique([tenantId, userId])`)
   - `StoreMembership` (`id`, `tenantId`, `membershipId`, `storeId`, `roleOverride`, `isActive`, `@@unique([membershipId, storeId])`)
   - `TenantSettings` (`tenantId` PK/FK, `reservationTtlMinutes`, `allowStorefrontCustomDomains`, etc.)
   - `Subscription` (`id`, `tenantId`, `planCode`, `status`, `startsAt`, `endsAt`)
   - `FeatureEntitlement` (`id`, `tenantId`, `featureKey`, `enabled`, `limitValue`, `@@unique([tenantId, featureKey])`)
3. **Storefront Columns on `Store` + `Product`:**
   - `Store`: `slug` (`VARCHAR(80)` unique), `customDomain` (`VARCHAR(160)` unique nullable), `storefrontEnabled`, `onlineOrderingEnabled`, `deliveryEnabled`, `pickupEnabled`, `minOrderAmount`, `deliveryFee`, `freeDeliveryAbove`, `serviceablePincodes` (`TEXT[]`), `estimatedPrepMins`, `openingHoursJson`, `logoUrl`, `bannerUrl`, `description`, `themeAccentColor`.
   - `Product`: `onlineVisible` (`Boolean @default(true)`), `onlineDescription` (`Text?`), `maxOrderQty` (`Decimal?`), `onlinePriceOverride` (`Decimal?`).
4. **Inventory Reservation:**
   - `InventoryBalance`: add `reservedQty Decimal @default(0) @db.Decimal(14, 3)` (invariant: `0 <= reservedQty <= onHandQty` when negative stock disallowed).
   - `InventoryReservation`: `id`, `tenantId`, `storeId`, `orderId`, `productId`, `reservedBaseQty`, `status` (`ACTIVE | CONSUMED | RELEASED | EXPIRED`), `expiresAt`, `releasedAt`.
5. **Customer Storefront Auth, Cart & Online Orders:**
   - `CustomerAccount` (`id`, `phone` unique, `fullName`, `isActive`), `OtpChallenge` (`id`, `phone`, `codeHash`, `purpose`, `expiresAt`, `attempts`, `consumedAt`), `CustomerSession` (`id`, `customerAccountId`, `tokenHash` unique, `expiresAt`, `revokedAt`), `CustomerAddress` (`id`, `customerAccountId`, `label`, `line1`, `line2`, `landmark`, `pincode`, `city`, `isDefault`), `CustomerStoreLink` (`tenantId`, `storeId`, `customerAccountId`, optional verified `udhaarCustomerId`).
   - `OnlineCart` & `OnlineCartItem` (strictly scoped to one `tenantId` + `storeId` + `customerAccountId` or `guestCartToken`).
   - `OnlineOrder`, `OnlineOrderItem`, `OnlineOrderEvent` (immutable status timeline + actor tracking + weigh adjustment approval fields), `OnlineOrderPayment`.

---

## 4. Non-Destructive Multi-Step Migration Strategy

Migrations will run in **3 backward-compatible phases** (expand -> backfill & validate -> enforce):

### Step A — Expand (Nullable Columns & New Tables)
1. Add nullable `slug`, `status`, `planCode` columns to `Business` and storefront columns to `Store` & `Product`.
2. Create `UserMembership`, `StoreMembership`, `TenantSettings`, `Subscription`, `FeatureEntitlement`.
3. Add nullable `tenantId` columns to all store-scoped parent & child tables (`ALTER TABLE ... ADD COLUMN "tenantId" UUID`).
4. Add `reservedQty` (`DEFAULT 0`) to `InventoryBalance` and create reservation, storefront auth, cart, and order tables.

### Step B — Idempotent Data Backfill & Default Tenant Creation
Run an idempotent SQL/Node migration script inside a controlled maintenance window (after taking full `pg_dump` backup via `scripts/backup-db.sh`):
1. **Default Tenant Creation / Existing Shop Backfill:**
   - For every existing `Business` row:
     - Generate URL-safe unique `slug` from `Business.name` (e.g., `shree-ganesh-kirana`), set `status = 'ACTIVE'`, `planCode = 'CORE'`.
     - Create `TenantSettings`, `Subscription` (`CORE`, `ACTIVE`), and default `FeatureEntitlement` rows (`online_store = false` by default unless configured, `max_stores = 1`).
   - For every existing `Store` row:
     - Generate unique `Store.slug` from `Store.name` / `Store.code`.
   - Backfill `tenantId` on every store-scoped table:
     ```sql
     UPDATE "Product" t SET "tenantId" = s."businessId"
     FROM "Store" s WHERE t."storeId" = s."id" AND t."tenantId" IS NULL;
     ```
     *(Repeated across all 30+ store-scoped tables + parent-join updates for child line tables such as `SaleItem`, `JournalLine`, `PurchaseItem`, etc.)*
   - Backfill `UserMembership` and `StoreMembership` from every existing `User` (`tenantId = store.businessId`, `storeId = user.storeId`, `role = user.role`); for existing `OWNER` users, grant `StoreMembership` to all active branch stores under their `businessId` to preserve multi-branch switching.
   - Preserve all existing UUIDs, invoice numbers (`INV-FY...`), stock movements, customer balances, and GL journal lines unchanged.

### Step C — Validation Gate Before Tightening Constraints
Before applying `NOT NULL` or FKs:
1. Run verification queries confirming **0** `NULL` `tenantId` rows across all mandatory tables (`LoginHistory.tenantId` allowed null only when `storeId IS NULL`).
2. Confirm every `tenantId` matches `Store.businessId` on every row (`COUNT(*) = 0` mismatches).
3. Run KiranaOS's authoritative `verifyIntegrity(storeId)` across **every** existing store and verify `7/7` invariants pass (`trialBalanceZero`, `stockQtyMatchesMovements`, `batchesMatchTrackedStock`, `inventoryAssetMatchesGl1300`, `customerReceivablesMatchGl1200`, `supplierPayablesMatchGl2000`, `cashbookMatchesGl1000`).
4. Verify `UserMembership` & `StoreMembership` counts cover 100% of active `User` rows.

### Step D — Enforce Constraints, Composite Indexes & RLS
1. `ALTER TABLE ... ALTER COLUMN "tenantId" SET NOT NULL` and add `FOREIGN KEY ("tenantId") REFERENCES "Business"("id") ON DELETE RESTRICT`.
2. Add composite indexes `(tenantId, storeId, ...)` matching query access paths (e.g., `(tenantId, storeId, createdAt DESC)`).
3. Enable PostgreSQL Row-Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) with scoped policies using `current_setting('app.current_tenant_id', true)`.

---

## 5. Backup & Rollback Procedures

- **Pre-Migration Backup:** Execute `./scripts/backup-db.sh` and `./scripts/verify-backup.sh` before running any production migration, capturing both custom-format `pg_dump` and checksum verification.
- **Rollback Plan:**
  - Because Steps A–B are purely additive until Step D, any issue during Step A/B/C can roll back cleanly by dropping newly added columns/tables or restoring from the verified pre-migration backup (`./scripts/restore-db.sh`).
  - Step D constraint enforcement is deployed only after staging dry-run migration + `verifyIntegrity()` + integration test suite pass on a clone of the production database.
