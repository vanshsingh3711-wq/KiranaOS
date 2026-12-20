# KiranaOS Multi-Tenant SaaS & Online Store — Implementation Roadmap

Every task below is an independently testable vertical slice executed strictly sequentially per Phase. Each phase stops upon passing all tests, typecheck, lint, and acceptance criteria until `NEXT PHASE` / `START PHASE N` is instructed.

---

## Phase 0 — Audit and Engineering Artifacts (`DONE`)

- **SAAS-000:** Complete repository inspection (`EXISTING_PROJECT_AUDIT.md`), multi-tenant architecture (`MULTITENANCY_ARCHITECTURE.md`), migration strategy (`DATABASE_MIGRATION_PLAN.md`), tenant security (`TENANT_SECURITY.md`), Online Store PRD/lifecycle/UI-UX/API specs (`docs/online-store/*`), roadmap, and `progress.md` update. **Status:** `DONE`

---

## Phase 1 — Multi-Tenant Database Foundation

### `SAAS-001` — Expand Schema with Tenant, Membership, Subscription & Entitlement Models
- **Objective:** Extend `Business` (`slug`, `status`, `planCode`), `Store` (storefront `slug` & config columns), `Product` (online visibility/description/maxOrderQty), `InventoryBalance` (`reservedQty`), and add `UserMembership`, `StoreMembership`, `TenantSettings`, `Subscription`, `FeatureEntitlement`, `OnlineOrder*`, `InventoryReservation`, and `CustomerAccount*` tables in an additive migration.
- **Dependencies:** Phase 0 (`SAAS-000`).
- **Files Affected:** `prisma/schema.prisma`, `prisma/migrations/*_add_saas_multitenancy_foundation/`.
- **Technical Implementation:** Add enums & models with nullable `tenantId` columns on existing tables (`Expand` phase) so existing queries remain unbroken while schema generates cleanly.
- **Tests:** `pnpm db:validate`, migration apply check on `kiranaos_test`.
- **Acceptance Criteria:** Schema validates cleanly, `prisma generate` succeeds, existing 45 Vitest files continue passing unchanged.
- **Completion Status:** `DONE`

### `SAAS-002` — Idempotent Existing-Data Backfill & Integrity Validation Script
- **Objective:** Migrate the existing KiranaOS shop into Tenant #1 safely without data loss.
- **Dependencies:** `SAAS-001`.
- **Files Affected:** `scripts/backfill-saas-tenants.mjs`, `tests/integration/saas-migration-backfill.test.ts`.
- **Technical Implementation:** Create default tenant slug/settings/subscription (`CORE`) from existing `Business`, generate store `slug`, backfill `tenantId` on all 30+ parent and child tables, generate `UserMembership` & `StoreMembership` from existing `User` records, and verify 0 nulls/mismatches + 7/7 `verifyIntegrity(storeId)`.
- **Tests:** Integration test seeding a single-store DB fixture -> running backfill -> asserting `7/7` reconciliation invariants & preserved invoice/ledger records.
- **Acceptance Criteria:** 0 null `tenantId` rows on mandatory tables, 0 GL/inventory mismatches, idempotent re-run produces identical state.
- **Completion Status:** `DONE`

### `SAAS-003` — Enforce `NOT NULL` Tenant FKs, Composite Indexes & PostgreSQL RLS Policies
- **Objective:** Lock down database-layer tenant isolation after backfill validation.
- **Dependencies:** `SAAS-002`.
- **Files Affected:** `prisma/schema.prisma`, `prisma/migrations/*_enforce_tenant_rls/`, `src/shared/db/tenant-tx.ts`.
- **Technical Implementation:** Make `tenantId` `NOT NULL` with FK to `Business(id)`, add `(tenantId, storeId, ...)` composite indexes, enable PostgreSQL RLS policies keyed on `app.current_tenant_id`, and implement `withTenantTx` helper.
- **Tests:** `tests/integration/saas-rls.test.ts` verifying fail-closed `0`-row behavior when `app.current_tenant_id` is unset or mismatched.
- **Acceptance Criteria:** Direct SQL/Prisma cross-tenant access blocked at PostgreSQL layer; existing test suite passes inside `withTenantTx`.
- **Completion Status:** `DONE`

---

## Phase 2 — Tenant Authentication & Isolation

### `SAAS-004` — Tenant-Disambiguated Login & Membership-Backed Session Context
- **Objective:** Prevent username collisions across independent tenants and enforce membership checks on every request.
- **Dependencies:** `SAAS-003`.
- **Files Affected:** `src/modules/auth/schema.ts`, `src/modules/auth/service.ts`, `src/modules/auth/session.ts`, `src/components/auth/login-form.tsx`, `src/app/api/v1/auth/login/route.ts`.
- **Technical Implementation:** Update login to accept `storeCode` / `tenantSlug` (or unambiguous unique email/phone); resolve `UserMembership` + `StoreMembership` + `Tenant.status` inside `getAuthContextFromToken` and `requireMerchantContext`; attach `tenantId` and active entitlements to `AuthContext`.
- **Tests:** `tests/integration/phase1-auth-store.test.ts` + new tests with two tenants having identical username `owner`.
- **Acceptance Criteria:** Shop A `owner` cannot authenticate into Shop B or collide with Shop B `owner`; suspended tenants are rejected with `403`.
- **Completion Status:** `DONE`

### `SAAS-005` — Tenant-Scoped Core Service Hardening & Cross-Tenant Security Suite
- **Objective:** Audit and enforce `{ tenantId, storeId }` scoping + entitlement guards across all existing `/api/v1/*` services & `StorageAdapter`.
- **Dependencies:** `SAAS-004`.
- **Files Affected:** `src/modules/auth/entitlements.ts`, `src/modules/staff/staff.service.ts`, `src/modules/store/multistore.service.ts`, `src/shared/storage/storage.ts`, `tests/integration/tenant-isolation.test.ts`.
- **Technical Implementation:** Membership-based staff listing/management; strict `tenantId` guard on `switchSessionStore`; tenant-isolated storage keys (`tenants/{tenantId}/stores/{storeId}/...`); `requireEntitlement(featureKey)` guard.
- **Tests:** Comprehensive cross-tenant IDOR, branch-switch, upload traversal, and export attack suite (`tests/integration/tenant-isolation.test.ts`).
- **Acceptance Criteria:** Every cross-tenant read/mutate/switch attempt returns `403`/`404` with 0 leaked records.
- **Completion Status:** `DONE`

---

## Phase 3 — Store Onboarding & SaaS Configuration

### `SAAS-006` — Multi-Tenant Business Onboarding API & `/onboarding` Screen
- **Objective:** Allow new independent kirana stores to onboard on KiranaOS alongside existing `/setup` initial install flow.
- **Dependencies:** `SAAS-005`.
- **Files Affected:** `src/modules/onboarding/onboarding.service.ts`, `src/app/api/v1/onboarding/tenant/route.ts`, `src/app/onboarding/page.tsx`, `src/components/auth/onboarding-form.tsx`.
- **Technical Implementation:** Remove the single-shop `userCount > 0` blocker cleanly by keeping `/setup` for empty DBs and adding `/onboarding` (plus `/api/v1/onboarding/tenant`) that provisions `Tenant`, `Store` (unique slug + code), `Subscription`, `FeatureEntitlement`, COA defaults, Owner user, memberships, and session atomically.
- **Tests:** Integration tests onboarding 3 distinct tenants (`Shop A`, `Shop B`, `Shop C`) and verifying complete isolation.
- **Acceptance Criteria:** New shops onboard in 1 step, receive unique `/store/[slug]` readiness, and never touch existing shops' data.
- **Completion Status:** `DONE`

### `SAAS-007` — Storefront Branding, Delivery Settings & Entitlement Management UI
- **Objective:** Let merchants configure their online storefront, delivery/pickup rules, asset uploads, and product online visibility.
- **Dependencies:** `SAAS-006`.
- **Files Affected:** `src/modules/store/storefront-settings.service.ts`, `src/app/api/v1/storefront-settings/route.ts`, `src/app/api/v1/uploads/store-asset/route.ts`, `src/app/settings/page.tsx`, `src/components/store/storefront-settings-form.tsx`, `src/components/catalog/product-form.tsx`.
- **Technical Implementation:** Storefront settings form (slug, logo/banner upload, open hours, delivery/pickup toggles, min order, delivery fee, free delivery threshold, pincodes, prep time) gated by `online_store` entitlement + product `onlineVisible`/`onlineDescription`/`maxOrderQty` controls.
- **Tests:** Unit + integration tests for slug validation, pincode list validation, upload path isolation, and entitlement enforcement.
- **Acceptance Criteria:** Core-plan tenant cannot activate storefront unless `online_store` entitlement is enabled; subscribed merchant configures branding and delivery rules cleanly.
- **Completion Status:** `DONE`

---

## Phase 4 — Customer Storefront PWA

### `SAAS-008` — Public Storefront Resolver, Catalog APIs & PWA `/store/[slug]` Shell
- **Objective:** Build the reusable mobile-first customer storefront shell and catalog discovery endpoints.
- **Dependencies:** `SAAS-007`.
- **Files Affected:** `src/modules/online-store/storefront.queries.ts`, `src/app/api/public/store/[slug]/route.ts`, `src/app/api/public/store/[slug]/products/route.ts`, `src/app/store/[slug]/page.tsx`, `src/components/storefront/*`.
- **Technical Implementation:** Resolve tenant store by `[slug]`; enforce `isActive && storefrontEnabled && online_store` entitlement; render branded mobile-first PWA storefront with category chips, Hinglish/Hindi/Marathi alias search, product detail view, packaged/loose unit options, and live `availableQty = onHandQty - reservedQty` badges (excluding cost prices).
- **Tests:** Integration tests verifying cross-tenant product isolation, hidden/inactive products excluded, zero cost leakage, and disabled storefront `404`/`403`; Playwright mobile (`360px`) & desktop checks.
- **Acceptance Criteria:** `/store/shop-a` and `/store/shop-b` show strictly their own products, prices, and branding from the same codebase.
- **Completion Status:** `DONE`

---

## Phase 5 — Customer Accounts & Shopping Cart

### `SAAS-009` — Mobile OTP Auth Provider & Customer Address Book
- **Objective:** Implement mobile OTP authentication (`CustomerAccount`, `OtpProvider`) and saved delivery addresses without mixing into merchant Udhaar Khata.
- **Dependencies:** `SAAS-008`.
- **Files Affected:** `src/modules/online-store/otp-provider.ts`, `src/modules/online-store/customer-auth.service.ts`, `src/app/api/public/store/[slug]/auth/*`, `src/app/api/public/store/[slug]/addresses/route.ts`, `src/app/store/[slug]/account/page.tsx`.
- **Technical Implementation:** Pluggable `OtpProvider` (mock dev/test provider + env-driven SMS/WhatsApp provider), rate limiting, max-5 attempt hashed OTP check, `kirana_cust_session` HTTP-only cookie, saved address CRUD, and zero automatic Udhaar linking.
- **Tests:** Unit + integration tests covering OTP expiry, max attempts, rate limits, cookie isolation (`kirana_cust_session` rejected on `/api/v1/*`), and Udhaar separation.
- **Acceptance Criteria:** Customers sign in via OTP, manage delivery addresses, and cannot access merchant endpoints or Khata balances.
- **Completion Status:** `DONE`

### `SAAS-010` — Tenant-Scoped Cart & Server-Validated Quantity/Unit Selection
- **Objective:** Build persistent single-store shopping cart supporting packaged units and loose-weight presets (`250g/500g/750g/1kg`).
- **Dependencies:** `SAAS-009`.
- **Files Affected:** `src/modules/online-store/cart.service.ts`, `src/app/api/public/store/[slug]/cart/*`, `src/app/store/[slug]/cart/page.tsx`.
- **Technical Implementation:** Persist `OnlineCart` per `(storeId, customerAccountId | guestToken)`; enforce `maxOrderQty` and live `availableQty`; always recalculate line pricing, GST, and delivery fee estimate server-side via `pricing.ts`; reject cross-store product additions.
- **Tests:** Integration tests for packaged & loose conversions (`750g` @ ₹140/kg = ₹105.00), cross-store product rejection, and stock ceiling validation.
- **Acceptance Criteria:** Cart never accepts frontend prices or items from another shop.
- **Completion Status:** `DONE`

---

## Phase 6 — Checkout, Stock Reservation & Order Creation

### `SAAS-011` — Transactional Checkout, Delivery Fee Calculation & Stock Reservation
- **Objective:** Convert cart to `OnlineOrder` (`PENDING`), compute delivery/pickup charges, and atomically reserve inventory to stop overselling.
- **Dependencies:** `SAAS-010`.
- **Files Affected:** `src/modules/online-store/checkout.service.ts`, `src/modules/online-store/reservation.service.ts`, `src/modules/inventory/inventory.service.ts`, `src/app/api/public/store/[slug]/checkout/route.ts`, `src/app/store/[slug]/checkout/page.tsx`.
- **Technical Implementation:** Lock `InventoryBalance` in ascending `productId` order; verify `onHandQty - reservedQty >= reqBaseQty`; increment `reservedQty`; create `InventoryReservation` with `expiresAt`; recalculate totals; enforce `minOrderAmount` & `serviceablePincodes`; create `OnlineOrder` (`PENDING`, `UNPAID` for `COD`/`PAY_AT_STORE`) with idempotency protection; add reservation expiry sweeper. Also enforce `availableQty` inside `deductStock()` for counter POS!
- **Tests:** Concurrency & overselling tests (two simultaneous checkouts + concurrent counter POS sale for last 1 unit), reservation expiry restoration, idempotent checkout replay.
- **Acceptance Criteria:** Total reserved + sold never exceeds `onHandQty`; expired/abandoned reservations release cleanly.
- **Completion Status:** `DONE`

---

## Phase 7 — Merchant Order Management & Customer Tracking

### `SAAS-012` — Merchant Online Orders Queue, Accept/Reject, Loose Weight & Substitution Workflow
- **Objective:** Add `/orders` workbench inside the existing Merchant Dashboard with accept, reject, prepare, weigh adjustment, and substitution approval flows.
- **Dependencies:** `SAAS-011`.
- **Files Affected:** `src/modules/online-orders/merchant-orders.service.ts`, `src/app/api/v1/online-orders/*`, `src/app/orders/page.tsx`, `src/components/online-orders/*`, `src/components/layout/sidebar.tsx`.
- **Technical Implementation:** Server-validated status transitions (`PENDING -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP | DISPATCHED`), actual weight reconciliation & substitution entry setting `requiresCustomerApproval = true` if total increases, audit logging, and reservation release on Reject/Cancel.
- **Tests:** Integration tests for invalid transition rejection, customer approval gate before pickup/dispatch when weight increases, and stock release on Reject.
- **Acceptance Criteria:** Merchant manages full order queue inside KiranaOS Dashboard with RBAC & entitlement enforcement.
- **Completion Status:** `DONE`

### `SAAS-013` — Customer Order Tracking, Adjustment Approval, Cancellation & Reorder
- **Objective:** Complete customer self-service order views (`/orders`, `/orders/[orderId]`), WhatsApp notifications, approval actions, and one-tap Reorder.
- **Dependencies:** `SAAS-012`.
- **Files Affected:** `src/app/api/public/store/[slug]/orders/*`, `src/app/store/[slug]/orders/page.tsx`, `src/app/store/[slug]/orders/[orderId]/page.tsx`.
- **Technical Implementation:** Customer order timeline, adjustment approve/reject endpoint, pre-dispatch cancel releasing stock, reorder copying active items into cart, optional WhatsApp order status notification via `whatsapp.service.ts`.
- **Tests:** Integration + Playwright tests for customer cancel, weight-increase approval, and reorder.
- **Acceptance Criteria:** Customer can track, approve/reject weight changes, cancel before dispatch, and reorder reliably.
- **Completion Status:** `DONE`

---

## Phase 8 — Financial, POS & Inventory Reconciliation Integration

### `SAAS-014` — Atomic Fulfillment -> `createSale()`, Payment Collection, Refunds & Reporting
- **Objective:** Fulfill delivered/picked-up orders through the existing `pos/sale.service.ts` + `accounting` engine once-and-only-once, and add Online Sales reporting.
- **Dependencies:** `SAAS-013`.
- **Files Affected:** `src/modules/online-orders/fulfillment.service.ts`, `src/modules/reports/reports.queries.ts`, `src/app/api/v1/online-orders/[id]/{deliver,refund}/route.ts`, `tests/integration/online-orders-accounting.test.ts`.
- **Technical Implementation:** On delivery/pickup completion, atomically mark `InventoryReservation` `CONSUMED`, decrement `reservedQty`, invoke `createSale()` (issuing invoice, single `SALE_OUT` stock deduction, WAC COGS, GST separation, Cashbook entry, balanced GL), and update `OnlinePaymentStatus` (`PAID`). On post-sale refund, trigger `createSalesReturn()`/`voidCompletedSale()` and record `REFUNDED`. Add Online Orders vs Counter POS split in P&L & Reports.
- **Tests:** Full financial & inventory integration test proving 1 online checkout + fulfillment passes **7/7 `verifyIntegrity(storeId)`** checks with zero double-deduction or duplicate GL revenue.
- **Acceptance Criteria:** `onHandQty` deducted once, `reservedQty` returns to `0`, GL trial balance = 0, cashbook & P&L match exact rupee/paise totals.
- **Completion Status:** `DONE`

---

## Phase 9 — Production Readiness & End-to-End Verification

### `SAAS-015` — Cross-Tenant Penetration Review, Performance Checks, Mobile E2E & Deployment Docs
- **Objective:** Final security audit, multi-tenant performance index review, full Vitest + Playwright Desktop/Mobile E2E verification, backup/restore verification, and SaaS deployment guide.
- **Dependencies:** `SAAS-014`.
- **Files Affected:** `tests/e2e/saas-online-store.spec.ts`, `tests/e2e/clean-test-db.ts`, `scripts/portable-db-snapshot.mjs`, `scripts/benchmark-10k-sku.mjs`, `src/proxy.ts`, `src/components/inventory/inventory-dialogs.tsx`, `.env.example`, `docs/deployment/SAAS_DEPLOYMENT.md`, `progress.md`.
- **Technical Implementation:** Audited every `/api/v1/*` and `/api/public/*` route, extended `src/proxy.ts` same-origin checks to `/api/public/*`, expanded `portable-db-snapshot.mjs` to all 63 tables, fixed inventory dialog unit-fetch race conditions, executed cross-tenant E2E scenarios (Shop A + Shop B onboard -> isolated storefronts -> OTP customer order -> loose-weight merchant adjustment -> customer approval -> delivery fulfillment -> 7/7 integrity reconciliation) & 10k-SKU `EXPLAIN ANALYZE` checks, and authored SaaS deployment documentation.
- **Tests:** Full `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm build`, `./scripts/verify-backup.sh`, `node scripts/benchmark-10k-sku.mjs`.
- **Acceptance Criteria:** Zero failing checks, zero cross-tenant leakage, 7/7 reconciliation passing per tenant, mobile & desktop responsive E2E clean.
- **Completion Status:** `DONE`
