# KiranaOS Smart Product Recommendation Engine — Implementation Roadmap

**Status:** All Phases Complete (`REC-000`–`REC-008` `DONE`)  
**Execution Rule:** Implement sequentially one phase at a time; verify tests, typecheck, lint, and `progress.md` at the end of every phase before moving on.

---

## Phase 0 — Architecture & Existing System Inspection (`DONE`)
- Inspected `prisma/schema.prisma`, `src/modules/online-store/*`, `src/components/storefront/*`, `src/shared/db/tenant-tx.ts`, RLS migration `20261219171000_enforce_tenant_constraints_and_rls`, `src/modules/auth/*`, and live DB (`Shree Ganesh Kirana (Main)`: 51 completed POS sales, 107 sale items, 0 online orders, 7 categories, 32 online-visible products).
- Delivered: `RECOMMENDATION_ARCHITECTURE.md`, `RECOMMENDATION_ALGORITHMS.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `IMPLEMENTATION_ROADMAP.md`.
- **Status:** `DONE` (zero code changes executed).

---

## Phase 1 — Schema Foundation & Product Similarity (`REC-001`)
- **Objective:** Add Prisma foundation models/enums (with `FORCE RLS` + tenant sync triggers) needed for Phase 1+, implement `ContentBasedRecommender` + `RecommendationFilter`, and expose `SIMILAR_PRODUCTS` (strictly alternatives, never complements).
- **Dependencies:** Phase 0.
- **Files Affected:**
  - `prisma/schema.prisma` + new migration `add_recommendation_engine_foundation`
  - `src/modules/recommendations/{types,config,content-based.recommender,recommendation-filter}.ts`
  - `tests/unit/recommendations-similarity.test.ts`
  - `tests/integration/recommendations-similarity.test.ts`
- **Tests:** Category/subcategory matching, brand & pack-size extraction (`500g`, `1kg`, `1L`), price proximity, loose-vs-packed matching, orphan/missing category fallback, out-of-stock/low-stock/hidden filtering, cross-tenant catalog isolation.
- **Acceptance Criteria:** Viewing `Tata Salt 1kg` ranks competing salt brands / pack sizes highest; out-of-stock and cross-store SKUs never appear; RLS fails closed under `kirana_app`.
- **Status:** `DONE`

---

## Phase 2 — Store-Specific Popularity & Trending (`REC-002`)
- **Objective:** Implement `PopularityRecommender` and per-tenant recomputation over `Sale` (`COMPLETED`) + unlinked `OnlineOrder` (`DELIVERED`) with zero double-counting.
- **Dependencies:** Phase 1.
- **Files Affected:**
  - `src/modules/recommendations/popularity.recommender.ts`
  - `src/modules/recommendations/compute-jobs.service.ts` (popularity job)
  - `tests/integration/recommendations-popularity.test.ts`
- **Tests:** Voided sales & cancelled online orders excluded; delivered order linked via `saleId` counted exactly once; `orders7d >= 2` guard prevents false `"Trending"` badge; separate rankings across Tenant A & Tenant B; new tenant with 0 sales falls back cleanly.
- **Acceptance Criteria:** `Shree Ganesh Kirana (Main)` ranks its 51 real completed POS sales accurately without mixing with other tenants.
- **Status:** `DONE`

---

## Phase 3 — Market Basket Co-Purchase Analysis (`REC-003`)
- **Objective:** Implement `AssociationRecommender` (`support`, `confidence`, `lift`, `pairCount`, composite score) for `FREQUENTLY_BOUGHT_TOGETHER` and multi-item `COMPLETE_YOUR_BASKET`.
- **Dependencies:** Phase 2.
- **Files Affected:**
  - `src/modules/recommendations/association.recommender.ts`
  - `src/modules/recommendations/compute-jobs.service.ts` (co-purchase job)
  - `tests/unit/recommendations-basket.test.ts`
  - `tests/integration/recommendations-copurchase.test.ts`
- **Tests:** Exact `support`/`confidence`/`lift` math; minimum pair threshold blocks noisy 1-off pairings; basket exclusion prevents recommending items already in cart; `bread + butter -> jam` multi-anchor boost; cancelled/voided orders excluded; cross-tenant isolation.
- **Acceptance Criteria:** Valid pairs persist into `ProductCoPurchase` per tenant with honest `fallbackUsed: true` when insufficient data exists.
- **Status:** `DONE`

---

## Phase 4 — Event Tracking & Customer Personalization (`REC-004`)
- **Objective:** Implement `event-tracker.service.ts`, `POST /api/public/store/[slug]/events`, `CustomerProductInteraction` rollups, `BUY_AGAIN` replenishment cadence scoring, and `PersonalizedRecommender` (signed-in + anonymous guest cookies).
- **Dependencies:** Phase 3.
- **Files Affected:**
  - `src/modules/recommendations/{event-tracker.service,personalized.recommender}.ts`
  - `src/app/api/public/store/[slug]/events/route.ts`
  - `tests/unit/recommendations-personalization.test.ts`
  - `tests/integration/recommendations-events-personalization.test.ts`
- **Tests:** Deduplication of retried `clientEventId`; cross-tenant product ID rejected; anonymous guest cookie (`kirana_rec_vid`) isolation; zero automatic Udhaar Khata leakage; time-decayed affinity scoring; repurchase cadence urgency (`BUY_AGAIN`); 90-day retention purge helper.
- **Acceptance Criteria:** Returning shoppers see accurate `BUY_AGAIN` and interest-driven candidates while guests remain strictly anonymous.
- **Status:** `DONE`

---

## Phase 5 — Hybrid Ranker & Public Recommendation API (`REC-005`)
- **Objective:** Implement `CandidateGenerator`, `HybridRanker` (semantic-preserving score fusion + category diversity caps + explainable `reasonCode`), merchant rule application (`PIN`/`EXCLUDE`/`PROMOTE`), cold-start fallback chain, and public endpoints.
- **Dependencies:** Phase 4.
- **Files Affected:**
  - `src/modules/recommendations/{candidate-generator,hybrid-ranker}.ts`
  - `src/app/api/public/store/[slug]/recommendations/{route,bundle/route}.ts`
  - `tests/integration/recommendations-hybrid-api.test.ts`
- **Tests:** Semantic separation check (never injects alternatives into `COMPLETE_YOUR_BASKET`); merchant `PIN` respects out-of-stock filter; merchant `EXCLUDE` removes SKU across sections; cold-start fallback for new tenant & new SKU; simulated DB failure returns graceful empty fallback instead of breaking storefront.
- **Acceptance Criteria:** All 6 recommendation types served via `/api/public/store/[slug]/recommendations` with full DTO safety (no cost fields).
- **Status:** `DONE`

---

## Phase 6 — Customer Online Store Integration (`REC-006`)
- **Objective:** Add reusable lazy-loaded recommendation carousels + impression/click telemetry across `/store/[slug]` (Home), `/store/[slug]/products/[productId]` (PDP), `/store/[slug]/cart` (Cart), and `/store/[slug]/search` (Search).
- **Dependencies:** Phase 5.
- **Files Affected:**
  - `src/components/storefront/{recommendation-carousel,storefront-catalog-client,storefront-product-detail,storefront-cart-client}.tsx`
  - `src/hooks/use-storefront-recommendations.ts`
  - `src/lib/recommendation-tracker.ts`
  - `src/app/store/[slug]/{page,products/[productId]/page,cart/page,search/page}.tsx`
  - `tests/e2e/storefront-recommendations.spec.ts`
- **Tests:** Desktop Chrome + Mobile 360px Playwright E2E verifying Home (`Popular`, `For You`, `Buy Again`), PDP (`Similar`, `Frequently Bought Together`), Cart (`Complete Your Basket` excluding cart items & auto-refreshing on Add), Search (`Related Products`), zero horizontal overflow, and storefront still works when recommendation endpoint returns `500`.
- **Acceptance Criteria:** Carousels load lazily without slowing initial page render or checkout; clicks & impressions record cleanly.
- **Status:** `DONE`

---

## Phase 7 — Merchant Controls & Recommendation Analytics (`REC-007`)
- **Objective:** Add `/api/v1/recommendations/*` endpoints and Merchant Dashboard controls (`/recommendations` or section in `/settings` + sidebar/reports link) for toggles, pins, exclusions, manual `ProductRelation` rules, manual recompute, and aggregated analytics (CTR, ATC rate, attributed revenue, top pairs).
- **Dependencies:** Phase 6.
- **Files Affected:**
  - `src/modules/recommendations/analytics.service.ts`
  - `src/app/api/v1/recommendations/{config,rules,rules/[id],relations,relations/[id],recompute,analytics}/route.ts`
  - `src/app/recommendations/page.tsx` + `src/components/recommendations/merchant-recommendations-console.tsx`
  - `src/components/layout/nav-config.ts` (and `en`/`hi`/`mr` keys)
  - `tests/integration/recommendations-merchant-analytics.test.ts`
- **Tests:** RBAC & `online_store` entitlement gates; cross-tenant analytics/rules isolation (`404`); `AuditLog(RECOMMENDATION_CONFIG_CHANGED)`; CTR/ATC/conversion math; honest attributed-vs-incremental labeling; zero raw customer browsing history exposed.
- **Acceptance Criteria:** Shopkeepers manage sections, pins, exclusions, relations, and inspect live performance cleanly inside KiranaOS Dashboard.
- **Status:** `DONE`

---

## Phase 8 — Optimization, Benchmark & End-to-End Verification (`REC-008`)
- **Objective:** End-to-end relevance audit, multi-tenant load/query benchmark (`EXPLAIN ANALYZE` on 10k SKUs + synthetic baskets), cache TTL verification, retention cleanup check, and full regression (`typecheck`, `lint`, `test`, `test:e2e`, `build`).
- **Dependencies:** Phase 7.
- **Files Affected:**
  - `scripts/benchmark-recommendations.mjs`
  - `scripts/recompute-recommendations.mjs`
  - `scripts/portable-db-snapshot.mjs` (add new recommendation tables!)
  - `progress.md`
- **Acceptance Criteria:** Zero failing tests, sub-50ms cached recommendation queries, zero cross-tenant leakage, clean backup/restore, honest conversion metrics.
- **Status:** `DONE`
