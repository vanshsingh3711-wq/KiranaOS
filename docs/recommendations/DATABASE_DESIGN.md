# KiranaOS Smart Product Recommendation Engine — Database Design

**Status:** Phase 0 Design Specification (No Migrations Executed Yet)  
**Database Engine:** PostgreSQL 15+ via Prisma 6.19.3  
**Security Standard:** Mandatory `tenantId` + `storeId`, `kirana_sync_tenant_from_store()` trigger, and `ENABLE` + `FORCE ROW LEVEL SECURITY` (`kirana_app` `NOBYPASSRLS`).

---

## 1. Entity Evaluation (No Redundant Tables)

Evaluation of the candidate entities proposed in requirements against existing KiranaOS schema:

| Proposed Entity | Decision | Rationale |
| :--- | :---: | :--- |
| `ProductRelation` | **CREATE** | Holds explicit merchant-curated & rule-based relationships (`SIMILAR`, `COMPLEMENTARY`, `PROMOTIONAL`, `SUBSTITUTE`) + priority weight. Enables cold-start curation. |
| `MerchantRecommendationRule` | **CREATE** | Single clean table for per-store section toggles (`enabled`), `PIN` / `EXCLUDE` overrides, promotional boosts, and configurable algorithm weights/thresholds (`configJson`). Avoids splitting into separate settings + pins tables. |
| `ProductEvent` | **CREATE** | Append-only behavioral event log (`VIEW`, `SEARCH`, `REC_CLICK`, `CART_ADD`, `CART_REMOVE`, `PURCHASE`) supporting anonymous visitor hashes (`anonVisitorId`) & `customerAccountId`. Retention window (`90 days` default) prevents unbounded growth. |
| `RecommendationImpression` | **CREATE** | Stores impression batches (`impressionId`, `recommendationType`, `algorithm`, `productId`, `position`, `sourceProductId`, `sourceCartHash`) strictly needed for CTR, add-to-cart, and attributed conversion analytics. |
| `CustomerProductInteraction` | **CREATE** | Compact pre-aggregated `(storeId, actorKey, productId)` summary (`viewCount`, `cartAddCount`, `purchaseCount`, `lastInteractedAt`, `affinityScore`). Eliminates scanning raw `ProductEvent` rows on every storefront request! |
| `ProductCoPurchase` | **CREATE** | Precomputed directed/paired market basket stats (`support`, `confidence`, `lift`, `pairCount`, `windowDays`) computed from `Sale` + unlinked `OnlineOrder`. |
| `ProductPopularity` | **CREATE** | Precomputed per-store popularity & trending metrics (`bestSellerScore`, `trendingScore`, `completedOrderCount`, `uniqueCustomerCount`, `totalUnitsSold`, `categoryRank`). |
| `ProductRecommendation` | **CREATE (Slim Cache)** | Precomputed `SIMILAR_PRODUCTS` cache (`sourceProductId -> recommendedProductId`, `score`, `reasonCode`, `algorithm`, `computedAt`, `expiresAt`). Avoids recomputing $O(N^2)$ content similarity on every PDP view. |
| `CustomerRecommendationProfile` | **CREATE** | Precomputed per-`(storeId, customerAccountId)` JSON summary (`categoryAffinities`, `brandAffinities`, `topBuyAgainJson`, `lastOrderAt`, `computedAt`). Never exposed raw to merchants. |

*(All 9 tables are non-redundant and cleanly separate **raw telemetry**, **precomputed ML/stat aggregates**, **merchant curation**, and **runtime caches**.)*

---

## 2. New Enums

```prisma
enum RecommendationType {
  SIMILAR_PRODUCTS
  FREQUENTLY_BOUGHT_TOGETHER
  COMPLETE_YOUR_BASKET
  BUY_AGAIN
  POPULAR_IN_STORE
  PERSONALIZED
}

enum ProductRelationType {
  SIMILAR
  COMPLEMENTARY
  PROMOTIONAL
}

enum RecommendationRuleAction {
  PIN
  EXCLUDE
  PROMOTE
}

enum ProductEventType {
  PRODUCT_VIEWED
  PRODUCT_SEARCHED
  RECOMMENDATION_CLICKED
  ADDED_TO_CART
  REMOVED_FROM_CART
  PRODUCT_PURCHASED
}
```

### Existing Enum Extension (Minimal)
- Add `RECOMMENDATION_CONFIG_CHANGED` to `AuditAction` (for tracking merchant toggles, pins, exclusions, and relation edits).

---

## 3. Proposed Table Schemas

All IDs use `@db.Uuid`; timestamps use `@db.Timestamptz(6)`; scores use `@db.Decimal(8, 4)` or `@db.Decimal(10, 6)` for deterministic ranking. Every table has `tenantId` + `storeId` with FK references (`onDelete: Restrict` or `Cascade` for ephemeral caches/events).

### 3.1 `MerchantRecommendationRule` (Config + Pins + Exclusions)
- Stores **both** store-level section toggles/thresholds (when `productId IS NULL` and `action IS NULL`? Better: keep a clean dedicated `RecommendationConfig` row or `action = CONFIG` enum! Wait — adding a tiny `RecommendationConfig` model with `storeId @unique` keeps constraints rock-solid without nullable unique index hacks):
  - **`RecommendationConfig`**: `id`, `tenantId`, `storeId` (`@unique`), `enabledTypes` (`String[]`), `maxItemsPerSection` (`Int @default(8)`), `lookbackDays` (`Int @default(90)`), `minPairCount` (`Int @default(2)`), `minSupport` (`Decimal @default(0.02)`), `minConfidence` (`Decimal @default(0.15)`), `minLift` (`Decimal @default(1.10)`), `contentWeightsJson` (`Json?`), `hybridWeightsJson` (`Json?`), `lastComputedAt` (`DateTime?`), `updatedAt`.
  - **`MerchantRecommendationRule`**: `id`, `tenantId`, `storeId`, `recommendationType` (`RecommendationType?`), `action` (`RecommendationRuleAction`: `PIN` | `EXCLUDE` | `PROMOTE`), `sourceProductId` (`Uuid?`), `targetProductId` (`Uuid`), `priority` (`Int @default(100)`), `isActive` (`Boolean @default(true)`), `startsAt` (`DateTime?`), `endsAt` (`DateTime?`), `note` (`VarChar(200)?`), `createdByUserId` (`Uuid`), `createdAt`, `updatedAt`.
  - **Indexes:** `[tenantId, storeId, isActive]`, `[storeId, recommendationType, action, isActive]`.

### 3.2 `ProductRelation` (Manual / Seeded Relationships)
- `id`, `tenantId`, `storeId`, `sourceProductId`, `targetProductId`, `relationType` (`SIMILAR` | `COMPLEMENTARY` | `PROMOTIONAL`), `weight` (`Decimal(6,4) @default(1.0)`), `isMerchantCurated` (`Boolean @default(true)`), `createdByUserId` (`Uuid?`), `createdAt`, `updatedAt`.
- **Unique:** `[storeId, sourceProductId, targetProductId, relationType]`.
- **Check Constraint (SQL migration):** `"sourceProductId" <> "targetProductId"`.

### 3.3 `ProductPopularity` (Precomputed Store Demand)
- `id`, `tenantId`, `storeId`, `productId`, `windowDays` (`Int @default(30)`), `completedOrderCount` (`Int`), `uniqueCustomerCount` (`Int`), `totalUnitsSold` (`Decimal(14,3)`), `recent7dOrders` (`Int`), `prior21dWeeklyAvg` (`Decimal(10,3)`), `weightedRevenue` (`Decimal(14,2)`), `bestSellerScore` (`Decimal(8,4)`), `trendingScore` (`Decimal(8,4)`), `categoryRank` (`Int`), `storeRank` (`Int`), `computedAt`.
- **Unique:** `[storeId, productId, windowDays]`.
- **Indexes:** `[tenantId, storeId, windowDays, bestSellerScore(sort: Desc)]`, `[storeId, windowDays, trendingScore(sort: Desc)]`.

### 3.4 `ProductCoPurchase` (Market Basket Analysis)
- `id`, `tenantId`, `storeId`, `sourceProductId`, `targetProductId`, `windowDays` (`Int @default(90)`), `pairCount` (`Int`), `sourceOrderCount` (`Int`), `targetOrderCount` (`Int`), `totalBaskets` (`Int`), `support` (`Decimal(8,6)`), `confidence` (`Decimal(8,6)`), `lift` (`Decimal(10,4)`), `compositeScore` (`Decimal(8,4)`), `computedAt`.
- **Unique:** `[storeId, sourceProductId, targetProductId, windowDays]`.
- **Indexes:** `[tenantId, storeId, sourceProductId, compositeScore(sort: Desc)]`, `[storeId, windowDays, pairCount(sort: Desc)]`.
- **Check Constraint:** `"sourceProductId" <> "targetProductId"`.

### 3.5 `ProductRecommendation` (Precomputed Similarity Cache)
- `id`, `tenantId`, `storeId`, `sourceProductId`, `targetProductId`, `recommendationType` (`RecommendationType`), `score` (`Decimal(8,4)`), `algorithm` (`VarChar(48)`), `reasonCode` (`VarChar(48)`), `position` (`Int`), `computedAt`, `expiresAt`.
- **Unique:** `[storeId, sourceProductId, recommendationType, targetProductId]`.
- **Indexes:** `[tenantId, storeId, sourceProductId, recommendationType, position(sort: Asc)]`, `[expiresAt]`.

### 3.6 `ProductEvent` (Raw Behavioral Events — 90-Day Retention)
- `id`, `tenantId`, `storeId`, `eventType` (`ProductEventType`), `clientEventId` (`VarChar(64)?` — dedupe key!), `anonVisitorId` (`VarChar(64)?`), `customerAccountId` (`Uuid?`), `productId` (`Uuid?`), `searchQuery` (`VarChar(120)?`), `recommendationType` (`RecommendationType?`), `algorithm` (`VarChar(48)?`), `sourceProductId` (`Uuid?`), `impressionId` (`Uuid?`), `position` (`Int?`), `orderId` (`Uuid?`), `saleId` (`Uuid?`), `quantity` (`Decimal(14,3)?`), `unitPrice` (`Decimal(14,2)?`), `metadataJson` (`Json?`), `occurredAt` (`DateTime @default(now())`).
- **Unique (partial SQL index):** `("storeId", "clientEventId") WHERE "clientEventId" IS NOT NULL` (prevents duplicate events from retried beacons!).
- **Indexes:** `[tenantId, storeId, occurredAt(sort: Desc)]`, `[storeId, eventType, occurredAt(sort: Desc)]`, `[storeId, customerAccountId, occurredAt(sort: Desc)]`, `[storeId, anonVisitorId, occurredAt(sort: Desc)]`.
- **Privacy:** No IP address, phone number, email, or name stored in `ProductEvent`.

### 3.7 `RecommendationImpression` (Attribution Log — 90-Day Retention)
- `id`, `tenantId`, `storeId`, `impressionGroupId` (`Uuid`), `recommendationType` (`RecommendationType`), `algorithm` (`VarChar(48)`), `reasonCode` (`VarChar(48)`), `productId` (`Uuid`), `sourceProductId` (`Uuid?`), `position` (`Int`), `anonVisitorId` (`VarChar(64)?`), `customerAccountId` (`Uuid?`), `fallbackUsed` (`Boolean @default(false)`), `shownAt` (`DateTime @default(now())`).
- **Indexes:** `[tenantId, storeId, shownAt(sort: Desc)]`, `[storeId, recommendationType, shownAt(sort: Desc)]`, `[storeId, impressionGroupId]`.

### 3.8 `CustomerProductInteraction` (Compact Interaction Rollup)
- `id`, `tenantId`, `storeId`, `actorKey` (`VarChar(96)` — e.g. `"acct:<uuid>"` or `"anon:<hash>"`), `customerAccountId` (`Uuid?`), `productId` (`Uuid`), `viewCount` (`Int @default(0)`), `cartAddCount` (`Int @default(0)`), `cartRemoveCount` (`Int @default(0)`), `recClickCount` (`Int @default(0)`), `purchaseCount` (`Int @default(0)`), `affinityScore` (`Decimal(10,4) @default(0)`), `lastInteractedAt`, `lastPurchasedAt`.
- **Unique:** `[storeId, actorKey, productId]`.
- **Indexes:** `[tenantId, storeId, actorKey, affinityScore(sort: Desc)]`.

### 3.9 `CustomerRecommendationProfile` (Per-Customer Personalization Summary)
- `id`, `tenantId`, `storeId`, `customerAccountId` (`Uuid`), `categoryAffinitiesJson` (`Json`), `brandAffinitiesJson` (`Json`), `buyAgainJson` (`Json`), `lastOrderAt` (`DateTime?`), `orderCount` (`Int @default(0)`), `computedAt`, `updatedAt`.
- **Unique:** `[storeId, customerAccountId]`.
- **Indexes:** `[tenantId, storeId, computedAt]`.

---

## 4. Row-Level Security (RLS) & Trigger Policy Matrix

All new tables MUST be added in their Prisma migrations with:
1. `trg_sync_tenant` calling `kirana_sync_tenant_from_store()`.
2. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY; ALTER TABLE ... FORCE ROW LEVEL SECURITY;`
3. Role-appropriate policies:
   - **Public Catalog-Readable (for `withPublicStoreTx`):** `RecommendationConfig`, `MerchantRecommendationRule`, `ProductRelation`, `ProductPopularity`, `ProductCoPurchase`, `ProductRecommendation` — `SELECT` allowed when `app.public_store_id = "storeId"::text` (only for active `storefrontEnabled` stores) OR full CRUD when `app.current_tenant_id = "tenantId"::text`.
   - **Private Shopper Telemetry (for `withTenantTx` only):** `ProductEvent`, `RecommendationImpression`, `CustomerProductInteraction`, `CustomerRecommendationProfile` — accessible ONLY when `app.current_tenant_id = "tenantId"::text` (never exposed via broad public read policies!). Storefront event beacons resolve `storeId` & `tenantId` via `resolvePublicStoreBySlug(slug)` and write strictly inside `withTenantTx({ tenantId, storeId }, ...)` while reading shopper profiles strictly filtered by `{ tenantId, storeId, customerAccountId | anonVisitorId }`.

---

## 5. Retention & Data Growth Strategy

- **Raw Events (`ProductEvent`, `RecommendationImpression`):** Purge rows older than `90 days` via a periodic per-tenant cleanup job (`DELETE FROM ... WHERE "storeId" = $1 AND "occurredAt" < now() - interval '90 days'`).
- **Precomputed Aggregates (`ProductPopularity`, `ProductCoPurchase`, `ProductRecommendation`):** Small bounded size per tenant (`O(SKUs)` to `O(20 * SKUs)`), upserted atomically in place.
- **Zero Impact on Accounting/Inventory Tables:** No foreign keys from `Sale`, `OnlineOrder`, `InventoryBalance`, or `JournalEntry` back to recommendation tables — guaranteeing recommendation maintenance or cleanup can **never** lock or block POS or accounting writes.
