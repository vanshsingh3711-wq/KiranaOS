# KiranaOS Smart Product Recommendation Engine — Architecture

**Status:** Phase 0 (Design & Inspection Complete — No Code Changes Yet)  
**Target Platform:** KiranaOS Multi-Tenant SaaS + Customer Online Storefront PWA  
**Scope:** Explainable, tenant-isolated, cold-start-ready recommendation engine tailored for Indian kirana stores (packaged + loose-weight SKUs).

---

## 1. Existing KiranaOS Assets Inspected & Reused

Phase 0 inspected the live codebase and database (`kiranaos`) directly:

| Asset | Location | Key Details & Reuse Strategy |
| :--- | :--- | :--- |
| **Product & Category Catalog** | `prisma/schema.prisma` (`Category`, `Product`, `ProductUnit`, `UnitOfMeasure`) | `Category` supports parent-child hierarchy (`parentId`), `isActive`. `Product` includes `name`, `brand`, `searchAliases` (Hinglish/Marathi tags!), `sku`, `barcode`, `hsnCode`, `measurementType` (`COUNT`/`MASS`/`VOLUME`/`OTHER`), `isLoose`, `sellingPrice`, `mrp`, `onlinePriceOverride`, `onlineVisible`, `onlineDescription`, `maxOrderQty`, `imageUrl`, `isActive`. |
| **Live Inventory Availability** | `prisma/schema.prisma` (`InventoryBalance`), `src/modules/online-store/storefront.queries.ts` | Live sellable stock is `availableBaseQty = max(0, onHandQty - reservedQty)`. Reused directly via `PUBLIC_PRODUCT_SELECT` & `mapPublicProductDto()` so recommendations **never** leak `purchasePrice`/cost fields and always respect live stock & loose-weight presets (`250g`/`500g`/`750g`/`1kg`). |
| **Sales & Online Orders** | `prisma/schema.prisma` (`Sale`, `SaleItem`, `OnlineOrder`, `OnlineOrderItem`) | Store-level demand & co-purchase analysis **reuses both** `Sale` (`status = 'COMPLETED'`, excluding `VOIDED`) and `OnlineOrder` (`orderStatus = 'DELIVERED'`, deduplicating orders already linked via `OnlineOrder.saleId` so delivered online orders are **never double-counted**). Live shop `Shree Ganesh Kirana (Main)` currently has **51 completed counter POS sales (`107` items)** and **0 online orders**, making unified POS + Online aggregation crucial for Day-1 relevance. |
| **Customer Identity & Privacy Boundary** | `CustomerAccount`, `CustomerSession`, `OnlineCart`, `OnlineCartItem`, `Customer` (Udhaar Khata) | Online shoppers authenticate via `kirana_cust_session` (`CustomerAccount`). Guests use per-store `kirana_guest_{storeId.slice(0,8)}` cart tokens. Merchant-maintained Udhaar `Customer` records remain **strictly isolated** unless explicitly linked in `CustomerStoreLink` with `verifiedAt IS NOT NULL`. |
| **Multi-Tenancy & RLS** | `src/shared/db/tenant-tx.ts`, `prisma/migrations/20261219171000_enforce_tenant_constraints_and_rls/migration.sql` | Non-superuser `kirana_app` (`NOBYPASSRLS`) with `FORCE ROW LEVEL SECURITY` using `app.current_tenant_id` (merchant) and `app.public_store_id` (public storefront). Every new recommendation table enforces `tenantId` + `storeId` triggers and fail-closed RLS. |
| **Storefront Entitlement & Auth** | `src/modules/auth/entitlements.ts`, `src/modules/auth/permissions.ts`, `src/modules/online-store/storefront.queries.ts` | Public resolution uses `resolvePublicStoreBySlug(slug)` checking `isActive`, `storefrontEnabled`, `Business.status === 'ACTIVE'`, active subscription, and `online_store` entitlement. Merchant endpoints use `requirePermission` + `requireEntitlement(auth, FEATURE_KEYS.ONLINE_STORE)`. |
| **Storefront Frontend Pages** | `src/app/store/[slug]/{page,search/page,products/[productId]/page,cart/page}.tsx` & `src/components/storefront/*` | Mobile-first 60:30:10 components reusing `StorefrontProductCard`, `StorefrontCartBar`, `dispatchStorefrontCartUpdate()`, and `getStorefrontSsrContext()`. |
| **CSRF, Headers, Logging & Audit** | `src/proxy.ts`, `src/shared/api/csrf.ts`, `src/shared/logging/logger.ts`, `src/modules/audit/audit.service.ts` | Mutating `/api/public/*` and `/api/v1/*` routes enforce `assertSameOrigin`. Pino log redaction covers sensitive tokens/cookies. Merchant rule changes log to `AuditLog`. |

### Existing Gaps Identified in Inspection
1. **No `Product` tags / pack-size normalization column:** Currently pack sizes live implicitly inside `name` (e.g., `"Amul Gold Milk 1L"`, `"Tata Salt Iodized 1kg"`) and `ProductUnit.factorToBase`. Phase 1 will parse normalized pack sizes cleanly in TypeScript from `Product.name` + `ProductUnit` and optionally support lightweight `tags` / `productType` in `ProductRelation` / metadata without breaking existing catalog forms.
2. **No browsing/search/impression telemetry tables:** Currently only finalized carts (`OnlineCart`) and orders/sales exist.
3. **No precomputed popularity, co-purchase, or content-similarity tables:** Currently storefront only sorts alphabetically (`orderBy: [{ name: "asc" }]`).
4. **No merchant curation / exclusion UI:** Shopkeepers cannot yet pin featured items, exclude slow/promotional items from carousels, or inspect top co-purchased pairs.

---

## 2. System Architecture (Modular Monolith)

The recommendation engine lives cleanly in its own bounded module: **`src/modules/recommendations/`**, strictly decoupled from POS checkout, inventory deduction, and accounting/GL posting.

```mermaid
flowchart TB
  subgraph Storefront["Customer Storefront PWA (/store/[slug]/*)"]
    Home["Home (Popular, For You, Buy Again)"]
    PDP["Product Detail (Similar, Frequently Bought Together)"]
    Cart["Cart (Complete Your Basket)"]
    Search["Search (Related Products)"]
    Tracker["Client Telemetry Beacon (Non-blocking)"]
  end

  subgraph Merchant["Merchant Dashboard (/settings & /reports or /recommendations)"]
    Config["Section Toggles, Pins, Exclusions & Rules"]
    AnalyticsUI["Performance & Co-Purchase Pairs Report"]
  end

  subgraph API["Next.js App Router API Layer"]
    PubRec["GET /api/public/store/[slug]/recommendations/*"]
    PubEvt["POST /api/public/store/[slug]/events"]
    MerAPI["/api/v1/recommendations/* (RBAC + online_store)"]
  end

  subgraph RecMod["src/modules/recommendations/"]
    Filter["RecommendationFilter (Stock, Visibility, Cart Exclusion, Pins, Exclusions)"]
    Ranker["HybridRanker (Per-Type Score Fusion & Diversification)"]
    Content["ContentBasedRecommender"]
    Assoc["AssociationRecommender (Market Basket)"]
    Pop["PopularityRecommender"]
    Pers["PersonalizedRecommender"]
    Gen["CandidateGenerator"]
    Jobs["Batch Compute / Refresh Jobs (Per-Tenant TX)"]
    Analytics["RecommendationAnalytics"]
  end

  subgraph Core["Reused KiranaOS Core & DB (PostgreSQL + RLS)"]
    SFQ["storefront.queries.ts (PUBLIC_PRODUCT_SELECT + mapPublicProductDto)"]
    Inv["InventoryBalance (onHandQty - reservedQty)"]
    Sales["Sale/SaleItem + OnlineOrder/OnlineOrderItem"]
    RecDB["Recommendation Tables (tenantId + storeId + FORCE RLS)"]
  end

  Home & PDP & Cart & Search --> PubRec
  Tracker --> PubEvt
  Config & AnalyticsUI --> MerAPI

  PubRec --> Gen
  Gen --> Content & Assoc & Pop & Pers
  Content & Assoc & Pop & Pers --> Ranker
  Ranker --> Filter
  Filter --> SFQ
  SFQ --> Inv
  PubEvt --> RecDB
  Jobs --> Sales & RecDB
  MerAPI --> Config & Analytics & Jobs
  Analytics --> RecDB
```

---

## 3. Core Architectural Components (`src/modules/recommendations/`)

| Component | Responsibility |
| :--- | :--- |
| `types.ts` | Shared types (`RecommendationType`, `RecommendationSource`, `ScoredCandidate`, `RecommendationResultDto`, config schemas). |
| `config.ts` | Default configurable weights, time windows, minimum support/confidence/lift thresholds, cache TTLs, and per-tenant overrides from `MerchantRecommendationRule` / `TenantRecommendationConfig`. |
| `candidate-generator.ts` | Orchestrates fetching candidates for a specific `RecommendationType` with strict timeouts (`<= 250 ms` budget for candidate queries) and fallback sequencing. |
| `content-based.recommender.ts` | Computes normalized similarity scores from `Category` (+ parent), `brand`, `measurementType`/`isLoose`, extracted pack size, `searchAliases`/tokens, and price proximity. |
| `association.recommender.ts` | Reads precomputed `ProductCoPurchase` pairs (`support`, `confidence`, `lift`, `pairCount`) for **Frequently Bought Together** and **Complete Your Basket** (filtering out same-product & same-type substitutes when appropriate). |
| `popularity.recommender.ts` | Reads precomputed `ProductPopularity` (`bestSellerScore`, `trendingScore`, `categoryRank`) scoped strictly per tenant (`storeId`). |
| `personalized.recommender.ts` | Builds **Buy Again** (repurchase cadence & recency) and **Recommended For You** (recency-decayed interaction profile + purchase affinities + co-purchase expansion). |
| `hybrid-ranker.ts` | Combines candidates **within** each semantic type (never mixing alternatives into complements), applies diversity caps (e.g., max 2 items per brand/category in broad carousels), and attaches explainable `reasonCode` & `algorithm` metadata. |
| `recommendation-filter.ts` | Hard business-rule gate: `tenantId` & `storeId` match, `isActive === true`, `onlineVisible === true`, live `availableBaseQty > 0`, exclude current cart items (for `COMPLETE_YOUR_BASKET` / `POPULAR_IN_STORE` when requested), exclude current PDP product, apply merchant exclusions, inject merchant-pinned items (only if eligible & in stock!). |
| `event-tracker.service.ts` | Validates, deduplicates (short window / client `eventId`), anonymizes guest IDs (`SHA-256` hashed if stored), and writes `ProductEvent`, `CustomerProductInteraction`, and `RecommendationImpression`. |
| `compute-jobs.service.ts` | Per-tenant transactional recomputation (`withTenantTx`) for `ProductPopularity`, `ProductCoPurchase`, `ProductRecommendation` (`SIMILAR` cache), and `CustomerRecommendationProfile`. Designed for both CLI/cron execution and on-demand merchant refresh. |
| `analytics.service.ts` | Aggregates impressions, recommendation clicks, CTR, attributed add-to-cart, attributed purchases, attributed revenue (explicitly labeled as **attributed**, distinct from incremental A/B lift), conversion rate, AOV, and RPV by recommendation type. |

---

## 4. Non-Negotiable Isolation & Failure-Safety Guarantees

1. **Zero Cross-Tenant Leakage:**
   - Every table includes `tenantId` + `storeId`, uses `kirana_sync_tenant_from_store` triggers, and enforces PostgreSQL `FORCE ROW LEVEL SECURITY`.
   - Public recommendation queries execute inside `withPublicStoreTx(storeId, ...)` or strictly tenant/store-scoped transactions; merchant APIs execute inside `withTenantTx({ tenantId, storeId }, ...)`.
   - **Never** pool popularity, co-purchases, or similarity across competing shops — even if two stores carry identical SKUs (`Tata Salt 1kg`).
2. **Semantic Separation of Recommendation Types:**
   - **Alternatives (`SIMILAR_PRODUCTS`)** are kept strictly distinct from **Complements (`FREQUENTLY_BOUGHT_TOGETHER`, `COMPLETE_YOUR_BASKET`)**, **Repurchase (`BUY_AGAIN`)**, **Store Demand (`POPULAR_IN_STORE`)**, and **Hybrid Personalization (`PERSONALIZED`)**.
3. **Graceful Degradation & Checkout Independence:**
   - All storefront recommendation sections load via non-blocking async boundaries / lazy client fetches with an internal timeout (`~1.5 s` HTTP client abort, `~300 ms` DB query budget).
   - If the recommendation subsystem throws, times out, or returns zero rows, storefront pages, cart updates, and checkout continue normally without errors.
   - Checkout (`checkoutStorefrontCart`) and POS (`finalizeSaleInTx`) **never** wait on recommendation computation.
4. **Customer Privacy & Udhaar Boundary:**
   - Guests are tracked only with a random opaque anonymous visitor ID (`kirana_rec_vid` cookie, HTTP-only, SameSite=Lax, no PII, no IP stored in raw event table).
   - Authenticated shoppers are keyed by `customerAccountId` (not phone number).
   - Merchants only see **aggregated** recommendation performance metrics and top co-purchased product pairs — **never** individual customer browsing or search histories.
   - Counter POS `Sale` rows without a linked online `CustomerAccount` contribute to store-level **popularity** and **market basket co-purchases**, never to an online shopper's personal `Buy Again` profile.
5. **No False Claims:**
   - UI labels reflect actual backing data: e.g., `"Frequently Bought Together"` is shown only when backed by qualifying `ProductCoPurchase` rows (`pairCount >= minPairCount`); if falling back to category/popular items, the response includes `fallbackUsed: true` and uses honest labeling (`"Popular Picks"` or `"You May Also Like"`).
6. **Zero Unjustified ML Complexity:**
   - No vector DBs, deep learning models, or LLM APIs are introduced. All algorithms are deterministic, inspectable, auditable TypeScript + SQL running on existing PostgreSQL 15+.
