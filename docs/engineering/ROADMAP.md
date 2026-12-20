# Development Roadmap: KiranaOS

This roadmap breaks KiranaOS into 12 structured implementation phases (Phases 0–11 for MVP Core, Phase 12 for Post-MVP Extensions). Each phase consists of small, independently testable vertical-slice tasks.

**Sequencing Note on Financial & Inventory Integrity:**  
Core double-entry ledger tables (`Account`, `JournalEntry`, `JournalLine`) and `CashbookEntry` are established early alongside Store Setup & Inventory (Phases 1–3) so that Purchases (Phase 4), POS Sales (Phase 5), Customer Udhaar Repayments (Phase 6), and Expenses (Phase 7) write balanced accounting & cashbook entries natively from day one—without temporary stubs or rework in Phase 8. Phase 8 then delivers full P&L computation, period comparisons, and end-to-end sub-ledger reconciliation.

---

## Phase 0 — Project Foundation

### TASK-001: Initialize Next.js + TypeScript Strict + Tooling Baseline
- **Objective:** Bootstrap the repository with Next.js App Router, strict TypeScript, Tailwind CSS, shadcn/ui base configuration, ESLint, and Vitest.
- **Prerequisites:** Node.js 24+, pnpm 12+.
- **Files/Modules Affected:** `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `.gitignore`, `.env.example`, `src/app/layout.tsx`, `src/app/globals.css`.
- **Implementation Instructions:** Initialize Next.js App Router project (`src/` layout, TypeScript strict mode `noUncheckedIndexedAccess: true`), install `lucide-react`, `zod`, `decimal.js`, `pino`, Tailwind CSS, shadcn/ui primitives (`button`, `input`, `card`, `badge`, `dialog`, `table`, `toast`), and configure Vitest + Playwright config skeletons.
- **Expected Output:** Clean Next.js project compiling with zero TS/lint errors.
- **Tests:** `pnpm typecheck`, `pnpm lint`, sample smoke Vitest test.
- **Acceptance Criteria:** `pnpm build` succeeds; strict TS checks active; `.env.example` documents all required env vars (`DATABASE_URL`, `SESSION_SECRET`, `NEXT_PUBLIC_APP_NAME`).
- **Dependencies:** None.
- **Completion Status:** `DONE`

### TASK-002: Docker Compose, PostgreSQL Connection & Prisma Setup
- **Objective:** Configure PostgreSQL development/test environment, Prisma ORM, and `/api/health` database probe.
- **Prerequisites:** Docker Engine + Compose OR local PostgreSQL 16+ installation (see `DEC-010`).
- **Files/Modules Affected:** `docker-compose.yml`, `prisma/schema.prisma`, `src/shared/db/prisma.ts`, `src/app/api/health/route.ts`, `scripts/db-reset-test.sh`.
- **Implementation Instructions:** Add `docker-compose.yml` for PostgreSQL 16 (`kiranaos` dev & `kiranaos_test` test DBs), configure Prisma singleton client with DECIMAL support, create initial baseline migration, and implement `/api/health` executing `SELECT 1`.
- **Expected Output:** Running Postgres connection and verified health endpoint.
- **Tests:** Integration test calling `GET /api/health` returning `200 { ok: true, db: "connected" }`.
- **Acceptance Criteria:** `npx prisma migrate status` clean; dev & test DBs strictly separated.
- **Dependencies:** `TASK-001`.
- **Completion Status:** `DONE` *(Local PostgreSQL dev/test servers provisioned via `prisma dev` without Docker; baseline migration `20261217184921_init_phase0_foundation` applied cleanly; `GET /api/health` verified against live Postgres)*

### TASK-003: Core Shared Utilities (Decimal Math, Errors, Logger, Idempotency, i18n Skeleton)
- **Objective:** Establish foundational cross-cutting primitives required by all domain modules.
- **Prerequisites:** `TASK-002`.
- **Files/Modules Affected:** `src/shared/decimal/money.ts`, `src/shared/errors/domain-error.ts`, `src/shared/api/response.ts`, `src/shared/logging/logger.ts`, `src/shared/idempotency/idempotency.ts`, `src/i18n/format.ts`, `src/i18n/messages/{en,hi,mr}.json`.
- **Implementation Instructions:** Implement `Decimal` rounding helpers (`roundMoney`, `roundCost`, `roundQty`), `DomainError` + API handler wrapper with PII/credential redaction, `IdempotencyRecord` Prisma model + `withIdempotency(tx, ...)` helper, `en-IN` INR formatter, `Asia/Kolkata` date formatter, and typed i18n dictionary loader for `en`, `hi`, `mr`.
- **Expected Output:** Reusable, strictly typed foundational utilities.
- **Tests:** Unit tests for decimal precision/rounding (`ROUND_HALF_UP`), `en-IN` currency formatting, and integration test for `withIdempotency` replay vs `409` payload mismatch.
- **Acceptance Criteria:** Zero native JS float math in money helpers; idempotency deduplicates concurrent identical keys cleanly.
- **Dependencies:** `TASK-002`.
- **Completion Status:** `DONE` *(Decimal math, DomainError, API envelopes, Pino logger, `en`/`hi`/`mr` i18n, and `withIdempotency` + `IdempotencyRecord` verified via unit tests and live PostgreSQL transaction integration tests)*

### TASK-004: Base Application Shell, Responsive Navigation & Shared UI Components
- **Objective:** Build the responsive desktop/tablet/mobile layout shell, sidebar, topbar, language toggle, loading skeletons, and empty/error state components.
- **Prerequisites:** `TASK-001`, `TASK-003`.
- **Files/Modules Affected:** `src/components/layout/app-shell.tsx`, `src/components/layout/sidebar.tsx`, `src/components/layout/mobile-nav.tsx`, `src/components/shared/{empty-state,error-banner,loading-skeleton,money-display}.tsx`, `src/app/page.tsx`.
- **Implementation Instructions:** Create clean shell with role-filtered navigation items (placeholders disabled until implemented—no fake metrics), mobile bottom bar, language switcher (`en | hi | mr`), and configurable app name header (`NEXT_PUBLIC_APP_NAME`).
- **Expected Output:** Responsive navigation frame across desktop (`1280px`) and mobile (`375px`).
- **Tests:** Component render tests + Playwright viewport responsiveness smoke test.
- **Acceptance Criteria:** Zero layout overflow on 360px mobile; keyboard focus states visible across navigation links.
- **Dependencies:** `TASK-001`, `TASK-003`.
- **Completion Status:** `DONE` *(Playwright browser binary not yet installed on host; verified via `tsc`, `eslint`, and `next build`)*

---

## Phase 1 — Authentication and Store Setup

### TASK-005: Database Schema for Business, Store, User, Session, COA, Sequences & AuditLog
- **Objective:** Add Prisma models and SQL migrations for multi-store foundation, staff auth, Chart of Accounts, sequences, and audit logging.
- **Prerequisites:** `TASK-002`, `TASK-003`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `prisma/migrations/*`, `src/modules/accounting/coa-seed.ts`, `src/modules/store/sequence.ts`.
- **Implementation Instructions:** Define `Business`, `Store`, `User`, `Session`, `LoginHistory`, `Account`, `ExpenseCategory`, `UnitOfMeasure`, `SequenceCounter`, and `AuditLog`. Implement `seedStoreDefaults(tx, storeId)` seeding ~16 system accounts, 8 default expense categories, and 9 standard units (`pcs`, `pkt`, `box`, `ctn`, `kg`, `g`, `L`, `ml`, `dz`).
- **Expected Output:** Migrated tables and deterministic store seed helper.
- **Tests:** Integration test verifying `seedStoreDefaults` creates balanced COA & default units idempotently.
- **Acceptance Criteria:** Migration applies cleanly to empty DB; foreign keys use `ON DELETE RESTRICT` on audit/ledger entities.
- **Dependencies:** `TASK-003`.
- **Completion Status:** `DONE` *(Schema migrated `20261217185803_add_phase1_auth_store_coa`; `seedStoreDefaults` & concurrent `nextDocumentNumber` verified against live PostgreSQL)*

### TASK-006: Initial Owner Setup Wizard & Secure Auth (Login/Logout/Session)
- **Objective:** Implement initial Owner onboarding when zero users exist, Argon2id password hashing, DB-backed HTTP-only sessions, login rate limiting, and `/login` + `/setup` pages.
- **Prerequisites:** `TASK-005`.
- **Files/Modules Affected:** `src/modules/auth/*`, `src/app/api/v1/bootstrap/{status,owner}/route.ts`, `src/app/api/v1/auth/{login,logout,me}/route.ts`, `src/app/(auth)/{login,setup}/page.tsx`.
- **Implementation Instructions:** Build `POST /api/v1/bootstrap/owner` (strictly locked when `User.count() > 0`), Argon2id hashing, SHA-256 session token table, sliding login failure rate limit + `LoginHistory` logging, and clean UI screens for `/setup` and `/login`.
- **Expected Output:** Working authentication flow redirecting unauthenticated users to `/login` (or `/setup` if fresh install).
- **Tests:** Integration tests for bootstrap lockout after 1st owner, wrong password lockout/rate limit, session expiry/revocation, and Playwright login flow.
- **Acceptance Criteria:** Passwords never logged or returned; `HttpOnly; SameSite=Lax` cookie enforced; disabled users rejected.
- **Dependencies:** `TASK-005`.
- **Completion Status:** `DONE` *(Bootstrap owner lockout, Argon2id hashing, SHA-256 DB sessions, rate limiting, `/setup`, `/login`, and `/api/v1/auth/*` verified via integration tests; Playwright browser login test deferred pending Chromium binary)*

### TASK-007: Server-Side RBAC Guard & Store Profile Settings
- **Objective:** Implement backend permission matrix (`OWNER`, `MANAGER`, `CASHIER`, `INVENTORY_MANAGER`) and Store Profile management screen (`/settings`).
- **Prerequisites:** `TASK-006`.
- **Files/Modules Affected:** `src/modules/auth/permissions.ts`, `src/modules/store/{schema,service}.ts`, `src/app/api/v1/store/route.ts`, `src/app/(dashboard)/settings/page.tsx`.
- **Implementation Instructions:** Implement `requirePermission(permission)` guard used across all endpoints; build Store Profile read/update endpoint & UI (store name, address, phone, GSTIN, GST registration type, receipt header/footer, `expiryAlertDays`, `defaultLocale`, `allowNegativeStock` warning/toggle) writing `AuditLog` on update.
- **Expected Output:** Working RBAC guard library + Store Settings configuration screen.
- **Tests:** Unit & integration tests proving `CASHIER`/`INVENTORY_MANAGER` receive `403` on `PATCH /api/v1/store`, while `OWNER` succeeds and logs `AuditLog`.
- **Acceptance Criteria:** Every permission key from Architecture Doc mapped and server-enforced.
- **Dependencies:** `TASK-006`.
- **Completion Status:** `DONE` *(21-permission RBAC matrix, `GET/PATCH /api/v1/store`, `AuditLog` diffing, and `/settings` UI verified via unit & integration tests)*

---

## Phase 2 — Product and Category Management

### TASK-008: Categories, Subcategories & Units of Measure Management
- **Objective:** Implement category hierarchy CRUD and system/store unit-of-measure lookup endpoints and UI.
- **Prerequisites:** `TASK-007`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/catalog/category.service.ts`, `src/app/api/v1/{categories,units}/route.ts`, `src/app/(dashboard)/products/categories/page.tsx`.
- **Implementation Instructions:** Add `Category` model & migration, build parent/subcategory CRUD preventing duplicate names under same parent and preventing circular parent links, and expose `GET /api/v1/units`.
- **Expected Output:** Manageable category tree & unit list.
- **Tests:** Integration tests for category hierarchy creation, duplicate rejection, and RBAC (`product:write`).
- **Acceptance Criteria:** Inactive categories hidden from default product selectors without breaking historical products.
- **Dependencies:** `TASK-007`.
- **Completion Status:** `DONE` *(Schema migrated `20261217190258_add_phase2_categories_products_units` with root partial unique index; hierarchy CRUD, cycle protection, inactive filtering, RBAC, and `/products/categories` UI verified)*

### TASK-009: Product Master & Multi-Unit Conversion Engine
- **Objective:** Build Product CRUD (`SKU`, `barcode`, `HSN`, `GST`, `taxMode`, pricing) and validated `ProductUnit` conversions (Carton→Pcs, Box→Packets, kg→g, L→ml).
- **Prerequisites:** `TASK-008`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/catalog/{product.schema,product.service,product.queries}.ts`, `src/app/api/v1/products/**/*.ts`, `src/app/(dashboard)/products/**/*.tsx`.
- **Implementation Instructions:** Add `Product` & `ProductUnit` models; validate unique SKU/barcode per store, `factorToBase > 0`, and unit barcode uniqueness; enforce cost field stripping for callers lacking `product:view_cost`; record `AuditLog` on price/tax/unit edits; build responsive product list, `/products/lookup` fast scanner search, and Product Form UI with live unit conversion preview.
- **Expected Output:** Full product catalog with multi-unit conversions.
- **Tests:** Unit tests for conversion math (`unitQty * factorToBase`); integration tests for unique SKU/barcode conflicts, cost redaction for `CASHIER`, and `AuditLog` creation on price change; Playwright product creation E2E.
- **Acceptance Criteria:** Products accurately convert purchase & sale units to base units; `baseUnitId` lock verified once movements exist (covered with Phase 3).
- **Dependencies:** `TASK-008`.
- **Completion Status:** `DONE` *(Product & multi-unit conversion engine, idempotent creation, barcode/SKU uniqueness, cost redaction for cashiers, POS lookup, `PRICE_CHANGED`/`TAX_CHANGED`/`UNIT_CHANGED` audit logs, and `/products` UI verified via unit & integration tests; Playwright E2E deferred pending Chromium binary)*

---

## Phase 3 — Inventory Engine

### TASK-010: Immutable Stock Movement Ledger, Balance Projection & Double-Entry Core
- **Objective:** Build `InventoryBalance`, `InventoryBatch`, `StockMovement`, and core `AccountingService.postJournalEntry` so every stock change is immutable and financially balanced.
- **Prerequisites:** `TASK-009`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/inventory/{inventory.service,batch.service,inventory.queries}.ts`, `src/modules/accounting/accounting.service.ts`.
- **Implementation Instructions:** Migrate `InventoryBalance`, `InventoryBatch`, `StockMovement`, `JournalEntry`, and `JournalLine`. Implement row-locked (`SELECT ... FOR UPDATE`) stock inward (`increaseStock`) and outward (`deductStock` with FEFO/FIFO batch allocation and strict `onHandQty >= reqQty` check) methods, plus `baseUnitId` lock check in `ProductService`.
- **Expected Output:** Reusable transactional inventory & journal core.
- **Tests:** Integration tests for FEFO batch depletion order, `UNIT_LOCKED` error on editing `baseUnit` after movement, and concurrent checkout race condition (`Promise.all` ensuring zero negative stock).
- **Acceptance Criteria:** `InventoryBalance.onHandQty === SUM(StockMovement.quantityDelta)` and `SUM(InventoryBatch.remainingQty) === onHandQty`.
- **Dependencies:** `TASK-009`.
- **Completion Status:** `DONE`

### TASK-011: Opening Stock, Stock Adjustments, Damage & Expiry Write-Offs
- **Objective:** Implement Opening Stock entry and authorized Stock Adjustments (`DAMAGE_WRITE_OFF`, `EXPIRY_WRITE_OFF`, `ADJUSTMENT_IN/OUT`) with UI & GL postings.
- **Prerequisites:** `TASK-010`.
- **Files/Modules Affected:** `src/app/api/v1/inventory/{balances,movements,batches,opening-stock,adjustments}/route.ts`, `src/app/(dashboard)/inventory/**/*.tsx`.
- **Implementation Instructions:** Build Opening Stock (`DR Inventory Asset / CR Owner Capital`) and Adjustments (`DR/CR Shrinkage vs Inventory Asset`) endpoints with mandatory `Idempotency-Key`, reason codes, `AuditLog`, and Inventory UI tabs (Balances, Movement Ledger, Batches & Expiry alerts, Adjustments modal).
- **Expected Output:** End-to-end inventory tracking, batch expiry view, and write-off workflow.
- **Tests:** Integration tests for Moving WAC calculation on opening stock, damage write-off GL & ledger balancing, and `CASHIER` RBAC rejection (`403`).
- **Acceptance Criteria:** Zero silent balance edits; every movement traces to actor, timestamp, and reason.
- **Dependencies:** `TASK-010`.
- **Completion Status:** `DONE`

### TASK-012: Physical Stock Count & Reconciliation Workflow + Inventory Health Views
- **Objective:** Implement physical stock count sessions (`StockCountSession`), variance preview, approval reconciliation, and Low-Stock/Expiring/Dead-Stock views.
- **Prerequisites:** `TASK-011`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/inventory/stock-count.service.ts`, `src/app/api/v1/inventory/stock-counts/**/*.ts`, `src/app/(dashboard)/inventory/counts/**/*.tsx`.
- **Implementation Instructions:** Add `StockCountSession` & `StockCountItem`; allow draft physical count entry; on Manager/Owner approval, compute `countedQty - liveSystemQty` under lock and append `STOCK_COUNT_GAIN` / `STOCK_COUNT_LOSS` movements + GL postings + `AuditLog`. Implement Low-Stock and Expiring/Dead-Stock query views.
- **Expected Output:** Safe physical stock reconciliation without overwriting concurrent sales.
- **Tests:** Integration test simulating a sale occurring *during* an open stock count before approval, verifying delta math reconciles accurately without losing the sale deduction.
- **Acceptance Criteria:** Approved stock count locks cleanly and passes inventory balance verification.
- **Dependencies:** `TASK-011`.
- **Completion Status:** `DONE`

---

## Phase 4 — Supplier and Purchase Management

### TASK-013: Supplier Profiles, Ledger & Purchase Orders (PO)
- **Objective:** Implement Supplier CRUD, append-only `SupplierLedgerEntry`, and Purchase Order (`DRAFT`/`ORDERED`/`CANCELLED`) management.
- **Prerequisites:** `TASK-009`, `TASK-010`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/suppliers/*`, `src/modules/purchases/po.service.ts`, `src/app/api/v1/{suppliers,purchase-orders}/**/*.ts`, `src/app/(dashboard)/suppliers/**/*.tsx`.
- **Implementation Instructions:** Migrate `Supplier`, `SupplierLedgerEntry` (supporting `OPENING_BALANCE_CREDIT` against `3000` Equity), `PurchaseOrder`, `PurchaseOrderItem`; build supplier search/CRUD, ledger view, and PO workflow (verifying POs do NOT alter stock or payables).
- **Expected Output:** Supplier directory and PO creation/tracking UI.
- **Tests:** Integration tests verifying PO creation leaves `InventoryBalance` and `Account 2000` untouched.
- **Acceptance Criteria:** Duplicate supplier phone/GSTIN handled gracefully; RBAC enforced.
- **Dependencies:** `TASK-009`, `TASK-010`.
- **Completion Status:** `DONE`

### TASK-014: Purchase Invoice / Goods Receipt & Moving WAC Engine
- **Objective:** Implement Purchase Receipt workflow converting purchase units to base units, updating Moving WAC, creating batches, posting supplier payables, and handling immediate partial/full payment.
- **Prerequisites:** `TASK-010`, `TASK-013`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/purchases/purchase.service.ts`, `src/app/api/v1/purchases/route.ts`, `src/app/(dashboard)/purchases/**/*.tsx`.
- **Implementation Instructions:** Migrate `Purchase`, `PurchaseItem`, `CashbookEntry` (schema foundation for cash/bank outflows); implement atomic purchase posting (`PURCHASE_IN`, proportional `freightCharges` allocation and conditional GST input credit vs capitalization per `Store.gstRegistrationType`, Moving WAC `(oldVal + inwardVal) / newQty`, `InventoryBatch`, `SupplierLedgerEntry CREDIT`, optional immediate payment `CashbookEntry` + `SupplierLedger DEBIT`, balanced `JournalEntry` hitting `1300 Inventory Asset` & `1400 Input GST`, never COGS).
- **Expected Output:** Complete Purchase Entry UI and atomic goods receipt backend.
- **Tests:** Unit + integration tests for multi-unit purchase WAC accuracy (e.g., 1 Carton of 24 pcs @ ₹240 then 1 Carton @ ₹288 -> WAC ₹11.00/pc), partial payment ledger math, PO linkage, and idempotency.
- **Acceptance Criteria:** Purchase creates zero P&L COGS/Expense impact; `Inventory Asset` & `Accounts Payable` reconcile 100%.
- **Dependencies:** `TASK-010`, `TASK-013`.
- **Completion Status:** `DONE`

### TASK-015: Supplier Payments & Purchase Returns
- **Objective:** Implement partial/full Supplier Payments and Purchase Returns (Debit Notes) reversing stock and payables accurately.
- **Prerequisites:** `TASK-014`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/purchases/purchase-return.service.ts`, `src/modules/suppliers/supplier-payment.service.ts`, `src/app/api/v1/{suppliers/[id]/payments,purchase-returns}/route.ts`.
- **Implementation Instructions:** Add `SupplierPayment`, `PurchaseReturn`, `PurchaseReturnItem`; enforce `returnQty <= purchased - returned` and available stock/batch check; post `PURCHASE_RETURN` movement, recalculate/preserve WAC safely on remaining qty, update `SupplierLedgerEntry`, Cashbook, and GL.
- **Expected Output:** Complete supplier settlement & debit note workflows in UI.
- **Tests:** Integration tests for overpayment prevention/handling, purchase return exceeding purchased qty (`422`), zero-stock boundary after full return, and rollback on insufficient shelf stock.
- **Acceptance Criteria:** `Supplier.currentPayableBalance == SUM(credit - debit) == Balance(Account 2000)`.
- **Dependencies:** `TASK-014`.
- **Completion Status:** `DONE`

---

## Phase 5 — Sales and POS

### TASK-016: Customer Core Schema & GST/Pricing Calculation Engine
- **Objective:** Add `Customer` & `CustomerLedgerEntry` base models (needed for POS credit sales) and build the decimal-safe GST + discount + split calculator.
- **Prerequisites:** `TASK-010`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/pos/pricing.ts`, `src/modules/customers/customer.service.ts`.
- **Implementation Instructions:** Migrate `Customer` & `CustomerLedgerEntry` tables; implement unit-tested pure calculation engine handling unit price conversion, line/bill discounts, `INCLUSIVE`/`EXCLUSIVE` GST splitting respecting store `gstRegistrationType`, and split-payment sum validation.
- **Expected Output:** Tested POS calculation library and customer schema ready for POS.
- **Tests:** Unit tests covering GST-inclusive MRP splits (5%, 12%, 18%, 28%), rounding edge cases (multi-item discount distribution), and Unregistered/Composition 0% output tax mode.
- **Acceptance Criteria:** `SUM(lineTotals) - billDiscount === grandTotal` with zero 1-paise drift.
- **Dependencies:** `TASK-010`.
- **Completion Status:** `DONE`

### TASK-017: Atomic POS Checkout, Split Payments, Hold/Resume Bills & Receipt Printing
- **Objective:** Implement complete POS backend (`Sale`, `SaleItem`, `SalePayment`) and fast keyboard/barcode POS screen (`/pos`) with Hold/Resume and printable receipts.
- **Prerequisites:** `TASK-016`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/pos/sale.service.ts`, `src/app/api/v1/sales/**/*.ts`, `src/app/(dashboard)/pos/page.tsx`, `src/components/pos/*`, `src/app/(dashboard)/sales/[id]/page.tsx`.
- **Implementation Instructions:** Build `POST /api/v1/sales` (`HELD` & `COMPLETED`), `POST /api/v1/sales/:id/complete`, `DELETE /api/v1/sales/:id/hold`; enforce stock lock, FEFO batch depletion, credit limit check when `creditAmount > 0`, `CashbookEntry` creation, `CustomerLedgerEntry` debit, and balanced GL (`Revenue`, `GST Output Payable`, `COGS`, `Inventory Asset`). Build POS split-screen UI with `F2/F4/F9` shortcuts, USB barcode capture, `localStorage` draft resilience, and A4/80mm print receipt CSS.
- **Expected Output:** High-speed functional POS counter screen and receipt viewer.
- **Tests:** Integration tests for walk-in cash sale, split Cash+UPI+Udhaar sale, held bill non-deduction -> resume validation, credit limit rejection, idempotent double-click replay, and Playwright POS checkout E2E.
- **Acceptance Criteria:** Checkout commits in single ACID transaction; GST never hits Revenue; credit sale hits Receivables & Revenue accurately.
- **Dependencies:** `TASK-016`.
- **Completion Status:** `DONE`

### TASK-018: Bill Cancellation (Void) & Sales Returns / Exchanges
- **Objective:** Implement Manager/Owner bill cancellation (compensating reversal) and partial/full Sales Returns & Exchange workflows.
- **Prerequisites:** `TASK-017`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/pos/{void.service,return.service}.ts`, `src/app/api/v1/sales/[id]/void/route.ts`, `src/app/api/v1/sales-returns/route.ts`, `src/app/(dashboard)/sales/**/*.tsx`.
- **Implementation Instructions:** Migrate `SalesReturn` & `SalesReturnItem`; block void if sale already has returns; reverse stock at frozen `saleItem.wacCostPerBaseUnit`, reverse Cashbook/Udhaar, post reversal GL + `AuditLog`; support partial returns (`returnedQty <= netReturnable`) with Cash/UPI/Udhaar/Exchange settlement.
- **Expected Output:** Sales History, Bill Detail, Void modal, and Return/Exchange workflow.
- **Tests:** Integration tests for void reversal integrity, partial return COGS reversal at original sale WAC, over-return `422` rejection, exchange credit linkage, and `CASHIER` `403` on void.
- **Acceptance Criteria:** Zero hard-deletes on sales; all ledgers reconcile after voids and returns.
- **Dependencies:** `TASK-017`.
- **Completion Status:** `DONE`

---

## Phase 6 — Customer and Udhaar

### TASK-019: Customer Profiles, Udhaar Ledger, Overdue Ageing & Statements
- **Objective:** Build complete Customer management UI (`/customers`, `/customers/[id]`), credit limit auditing, overdue ageing badges, and printable/CSV/WhatsApp-text customer statements.
- **Prerequisites:** `TASK-017`.
- **Files/Modules Affected:** `src/modules/customers/{customer.queries,customer.service}.ts`, `src/app/api/v1/customers/**/*.ts`, `src/app/(dashboard)/customers/**/*.tsx`.
- **Implementation Instructions:** Implement customer CRUD (including optional Day-1 opening Udhaar balance `OPENING_BALANCE_DEBIT` against `3000` Equity), credit limit editing with `AuditLog`, ageing buckets (`0-7`, `8-30`, `31-60`, `60+` days) from unpaid/FIFO credit sales, statement date filtering, CSV export, and plain-text copyable Udhaar reminder builder.
- **Expected Output:** Complete Customer & Udhaar tracking directory and passbook ledger UI.
- **Tests:** Integration tests verifying `AuditLog` on credit limit edits and exact ageing calculation.
- **Acceptance Criteria:** Walk-in vs registered customers clearly handled; phone numbers remain optional.
- **Dependencies:** `TASK-017`.
- **Completion Status:** `DONE`

### TASK-020: Customer Partial & Full Repayments (Zero Revenue Double-Counting)
- **Objective:** Implement `CustomerPayment` collection workflow reducing Receivables and logging Cashbook/Bank inflow without touching Sales Revenue.
- **Prerequisites:** `TASK-019`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/customers/payment.service.ts`, `src/app/api/v1/customers/[id]/payments/route.ts`.
- **Implementation Instructions:** Add `CustomerPayment`; implement atomic repayment (`CustomerLedgerEntry CREDIT`, `Customer.currentBalance` decrement, `CashbookEntry IN`, GL `DR Cash/Bank / CR 1200 Accounts Receivable`, `Idempotency-Key`); add fast "Collect Udhaar" modal on customer list & ledger screens.
- **Expected Output:** Auditable Udhaar repayment receipt and cash/UPI settlement.
- **Tests:** Integration test executing ₹1,000 credit sale -> ₹400 Cash + ₹600 UPI repayments across two days, asserting total Sales Revenue remains strictly equal to Day 1 net revenue and Customer Balance = `₹0.00`.
- **Acceptance Criteria:** `SUM(Customer.currentBalance) == Balance(Account 1200)` at all times.
- **Dependencies:** `TASK-019`.
- **Completion Status:** `DONE`

---

## Phase 7 — Expenses and Cashbook

### TASK-021: Operating Expenses Management & Void Workflow
- **Objective:** Build Expense recording, category filtering, attachment reference support, and void-only reversals.
- **Prerequisites:** `TASK-014` (CashbookEntry schema) & `TASK-005` (ExpenseCategory seed).
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/expenses/*`, `src/app/api/v1/{expenses,expense-categories}/**/*.ts`, `src/app/(dashboard)/expenses/**/*.tsx`.
- **Implementation Instructions:** Add `Expense` model; implement expense creation (`CashbookEntry OUT`, GL `DR Expense / CR Cash or Bank`), custom category management, attachment/receipt upload validation (size & MIME check), and void reversal (`VOIDED` + reversal GL + `AuditLog`).
- **Expected Output:** Expense screen with category summary and audit-safe reversals.
- **Tests:** Integration tests for expense creation, void reversal balancing, and unauthorized deletion check.
- **Acceptance Criteria:** Operating expenses never include owner drawings; zero hard-deletes.
- **Dependencies:** `TASK-014`.
- **Completion Status:** `DONE`

### TASK-022: Cash Register Open/Close, Owner Equity & Daily Cashbook Reconciliation
- **Objective:** Implement `CashRegisterSession` (Day Open / Day Close with note/coin count & Over/Short variance), `OWNER_DRAWING`/`OWNER_CAPITAL` flows, and Cashbook ledger UI.
- **Prerequisites:** `TASK-017`, `TASK-020`, `TASK-021`.
- **Files/Modules Affected:** `prisma/schema.prisma`, `src/modules/cashbook/*`, `src/app/api/v1/{cashbook,cash-register}/**/*.ts`, `src/app/(dashboard)/cashbook/**/*.tsx`.
- **Implementation Instructions:** Migrate `CashRegisterSession`; enforce single `OPEN` register via partial unique index; link cash channel `CashbookEntry` rows to open session; build Owner Equity modal (`DR 3100 Owner Drawings` / `CR 3000 Owner Capital`); implement Day Close checking `HELD` bills, calculating expected cash, recording physical count, and posting `Cash Over/Short (6200)` + `AuditLog` on non-zero variance.
- **Expected Output:** Complete daily galla management & cash/UPI ledger screen.
- **Tests:** Integration tests verifying expected closing cash formula across Cash sales, Cash Udhaar receipts, Cash expenses, Cash supplier payments, and Owner drawings + variance GL posting.
- **Acceptance Criteria:** Owner drawings verified excluded from operating expenses; cashbook reconciles with `Account 1000`.
- **Dependencies:** `TASK-017`, `TASK-020`, `TASK-021`.
- **Completion Status:** `DONE`

---

## Phase 8 — Financial Engine and P&L

### TASK-023: Management P&L Engine, Period Comparisons & Financial Reconciliation Suite
- **Objective:** Build the authoritative Financial Engine query/reconciliation service (`verifyIntegrity`, P&L statement, period comparison, AR/AP summary) and P&L report screen.
- **Prerequisites:** `TASK-015`, `TASK-018`, `TASK-020`, `TASK-022`.
- **Files/Modules Affected:** `src/modules/accounting/{pnl.service,reconciliation.service}.ts`, `src/app/api/v1/finance/reconciliation/route.ts`, `src/app/api/v1/reports/pnl/route.ts`, `src/app/(dashboard)/reports/pnl/page.tsx`.
- **Implementation Instructions:** Aggregate `JournalLines` in `Asia/Kolkata` date windows to produce Management P&L (Gross Sales, Sales Returns, Net Revenue excl. GST, COGS, Gross Profit & %, Operating Expenses by category, Inventory Shrinkage & Cash Variance, Net Operating Profit & %) alongside separated Cash/Receivable/Payable summary and prior-period delta comparison. Implement `verifyIntegrity(storeId)` checking all 7 invariants (Trial Balance, Stock Qty, Batches, Stock Value vs GL 1300, Customer AR vs GL 1200, Supplier AP vs GL 2000, Cashbook vs GL 1000).
- **Expected Output:** Tested P&L Engine and System Financial Integrity check endpoint/page.
- **Tests:** Comprehensive multi-day financial simulation integration test (opening stock -> credit & cash purchases -> purchase return -> cash/UPI/credit sales -> sales return -> customer repayment -> damage write-off -> expense -> owner drawing -> day close variance) asserting exact P&L numbers AND 7/7 integrity invariants passing.
- **Acceptance Criteria:** Zero discrepancy between sub-ledgers and GL control accounts; `finance:view_pnl` permission strictly enforced.
- **Dependencies:** `TASK-022`.
- **Completion Status:** `DONE`

---

## Phase 9 — Business Dashboard and Reports

### TASK-024: Business Dashboard (Live KPIs, Attention Feeds & Recharts Analytics)
- **Objective:** Replace home placeholder with live Dashboard (`/`) displaying date-filtered profitability vs cash KPIs, operational alerts, recent transactions, and Recharts trend visualizations.
- **Prerequisites:** `TASK-023`.
- **Files/Modules Affected:** `src/modules/dashboard/dashboard.queries.ts`, `src/app/api/v1/dashboard/route.ts`, `src/app/(dashboard)/page.tsx`, `src/components/dashboard/*`.
- **Implementation Instructions:** Build role-scoped dashboard loader computing today/period Net Sales, Gross Profit, Net Operating Profit, Expenses, Cash Collected, UPI/Digital Collected, Outstanding AR/AP, Inventory Valuation, Low-Stock/Expiring/Overdue alerts, Recent Transactions, and Recharts Daily/Monthly Sales+Profit & Expense Breakdown charts. Ensure zero hardcoded mock figures.
- **Expected Output:** Fast, informative shopkeeper dashboard on desktop & mobile.
- **Tests:** Integration test verifying dashboard numbers match P&L & Cashbook queries for same date range; Playwright dashboard filter & chart render check.
- **Acceptance Criteria:** Cashiers see safe counter view without confidential P&L/margins; Owner/Manager see live financial metrics.
- **Dependencies:** `TASK-023`.
- **Completion Status:** `DONE`

### TASK-025: Complete Business Reports Center & RFC-4180 CSV Exports
- **Objective:** Implement all 13 operational & analytical report views and secure UTF-8 BOM CSV export downloads.
- **Prerequisites:** `TASK-024`.
- **Files/Modules Affected:** `src/modules/reports/{reports.queries,csv-exporter}.ts`, `src/app/api/v1/reports/[reportType]/**/*.ts`, `src/app/(dashboard)/reports/**/*.tsx`.
- **Implementation Instructions:** Implement Sales, Purchases, P&L, Expenses, Inventory Valuation, Stock Movements, Stock Ageing / Fast-Slow-Dead Stock, Stock Adjustments, Expiry & Low-Stock, Product Profitability, Customer Ledgers, Supplier Ledgers, and Cashbook reports with pagination, date/entity filters, and CSV injection-safe exporter (`=`, `+`, `-`, `@` prefixed cells escaped + UTF-8 BOM for ₹/Hindi/Marathi).
- **Expected Output:** Unified Reports Center with printable views & CSV download.
- **Tests:** Unit tests for CSV formula-injection escaping & UTF-8 BOM; integration tests for Fast/Slow/Dead-stock & Product Profitability SQL accuracy; RBAC test ensuring `CASHIER` cannot export P&L or Product Profitability margins.
- **Acceptance Criteria:** Every report filters cleanly and exports valid CSV opening cleanly in Excel/LibreOffice.
- **Dependencies:** `TASK-024`.
- **Completion Status:** `DONE`

---

## Phase 10 — Store and Staff Operations

### TASK-026: Staff Management, Cashier Activity Tracking & Audit Log Viewer
- **Objective:** Implement Owner staff management (`/staff`), cashier-wise transaction & login history reports, and centralized read-only Audit Log explorer (`/audit`).
- **Prerequisites:** `TASK-007`, `TASK-024`.
- **Files/Modules Affected:** `src/modules/staff/*`, `src/modules/audit/audit.queries.ts`, `src/app/api/v1/{staff,audit-logs}/**/*.ts`, `src/app/(dashboard)/{staff,audit}/**/*.tsx`.
- **Implementation Instructions:** Build staff creation, role assignment, `maxDiscountPct` config, password reset, and user deactivation (atomically revoking active `Session` rows); build staff activity summary (`salesCount`, `salesTotal`, `voidCount`, `loginHistory`) and filterable `AuditLog` diff viewer (`beforeJson` vs `afterJson`).
- **Expected Output:** Full staff & governance operations console.
- **Tests:** Integration tests verifying deactivating a staff member immediately invalidates their active session cookie (`401`); RBAC test ensuring non-Owner cannot create/modify staff.
- **Acceptance Criteria:** All sensitive events across Phases 2–10 inspectable in Audit Log.
- **Dependencies:** `TASK-007`, `TASK-024`.
- **Completion Status:** `DONE`

---

## Phase 11 — Reliability and Production Readiness

### TASK-027: Full Localization Audit (`en`, `hi`, `mr`), Performance Indexing & Security Hardening
- **Objective:** Complete 100% English/Hindi/Marathi UI translation parity, verify PostgreSQL query plans & indexes, and audit security headers/CSRF/input sanitization.
- **Prerequisites:** `TASK-025`, `TASK-026`.
- **Files/Modules Affected:** `src/i18n/messages/{en,hi,mr}.json`, `prisma/migrations/*` (any missing trigram/composite indexes), `next.config.ts`, `src/middleware.ts`.
- **Implementation Instructions:** Run automated key-parity check across `en.json`, `hi.json`, `mr.json`; add `pg_trgm` / composite indexes for 10,000+ SKU barcode/name search benchmarks; add security headers & Origin validation on state-changing routes; verify zero secret leakage in client bundles or logs.
- **Expected Output:** Localized, indexed, security-hardened application.
- **Tests:** Automated i18n key completeness test, `EXPLAIN ANALYZE` query benchmark script on seeded 10k-SKU dataset (< 200ms search), security header assertions.
- **Acceptance Criteria:** All 3 languages complete with zero missing translation keys; POS search < 200ms on 10k SKUs.
- **Dependencies:** `TASK-025`, `TASK-026`.
- **Completion Status:** `DONE`

### TASK-028: Backup/Restore Automation, Deployment Docs & Full E2E Regression Suite
- **Objective:** Deliver verified PostgreSQL backup/restore scripts, production deployment guide, and full Playwright E2E regression suite.
- **Prerequisites:** `TASK-027`.
- **Files/Modules Affected:** `scripts/{backup-db,restore-db,verify-backup}.sh`, `docs/deployment/LOCAL_DEPLOYMENT.md`, `tests/e2e/*.spec.ts`.
- **Implementation Instructions:** Implement `pg_dump` backup & `pg_restore` verification scripts; write step-by-step local shop installation & backup guide; author and execute full Playwright E2E suite (Owner setup -> Store settings -> Product w/ units -> Purchase receipt -> POS Cash/UPI/Udhaar split -> Hold/Resume -> Return -> Udhaar repayment -> Expense -> Day close -> P&L & Dashboard verification) on desktop & mobile viewports.
- **Expected Output:** Production-ready KiranaOS MVP v1.0.
- **Tests:** Backup -> restore -> `verifyIntegrity()` test on clean DB; full Vitest + Playwright E2E green run.
- **Acceptance Criteria:** Zero failing tests, zero TypeScript/lint errors, verified backup restoration.
- **Dependencies:** `TASK-027`.
- **Completion Status:** `DONE`

---

## Phase 12 — Advanced Extensions (Post-MVP Roadmap)

*(Executed only after MVP v1.0 passes Phase 11 stability verification.)*

- **TASK-029 (Phase 12A — DONE):** PDF Invoice/P&L Export (`pdfkit` -> `/api/v1/sales/[id]/pdf`, `/api/v1/reports/pnl/pdf`) & Native `.xlsx` Multi-Sheet Workbook Exporter (`exceljs` -> `/api/v1/reports/[reportType]/export?format=xlsx` with Summary/Data/Metadata tabs and formula-injection protection).
- **TASK-030 (Phase 12A — DONE):** WhatsApp Click-to-Send Outbox Adapter (`WhatsAppOutbox` table + `20261218032806_add_phase12a_whatsapp_outbox` + `/api/v1/whatsapp/outbox` + Indian `+91` phone normalization + `wa.me` deep links & optional webhook API hook) for Digital Bills on `/sales/[id]` & Udhaar Reminders on `/customers/[id]`.
- **TASK-031 (Phase 12A — DONE):** Thermal ESC/POS 80mm/58mm raw byte generator (`escpos.ts` with Web Serial API & `.bin` download on `/sales/[id]`) & pure TypeScript Code128-B SVG Adhesive Barcode Label Sheet (`/products/labels`).
- **TASK-032 (Phase 12A — DONE):** Smart Restocking Suggestions (30d sales velocity, open-PO netting, supplier grouping + 1-click Draft PO via `createPurchaseOrder` on `/api/v1/inventory/restocking` + `preferredSupplierId` support on Product CRUD) & Expiring Batch Triage Workbench (`/inventory/restocking`).
- **TASK-033 (Phase 12B — DONE):** Offline POS Mutation Queue (`IndexedDB` `kiranaos_offline_v1` in `pos-queue.ts` + cached catalog snapshot fallback) + Deterministic Conflict-Resolution Engine (`offline-queue-drawer.tsx` with FIFO idempotent replay, `CONFLICT` quarantine on 4xx rejections, Load-into-Cart / Override-Credit-Retry / Discard resolution).
- **TASK-034 (Phase 12B — DONE):** Supplier Purchase Invoice OCR & Text Extraction (`invoice-ocr.service.ts` + `/api/v1/purchases/extract-invoice` supporting Gemini Vision when `GEMINI_API_KEY` is set or offline deterministic Indian GST/CSV parser) mapped to catalog SKUs & supplier GSTIN into `/purchases/new`.
- **TASK-035 (Phase 12B — DONE):** RS-232/USB Serial Weighing Scale Bridge (`weighing-scale.ts` parsing Essae/Equinox/Eagle/Contech frames via Web Serial API or manual frame on `/pos` weight SKUs) & Seasonal/Weekday Demand Forecasting (`forecasting.queries.ts` + `/api/v1/inventory/forecast` + festive boost panel on `/inventory/restocking`).
- **TASK-036 (Phase 12C — DONE):** Multi-Store Consolidated Hub (`multistore.service.ts`, `/stores`, `/api/v1/stores`, Owner-only branch creation & session switching via `/api/v1/stores/switch` with strict business isolation), WAC-Balanced Inter-Store Stock Transfers (`StoreTransfer`, `StoreTransferItem`, `TRANSFER_OUT`/`TRANSFER_IN`, GL `3900 Inter-Branch Stock Clearing`, `/api/v1/stores/transfers`), and GST Returns Prep (`gst-filing.service.ts`, `/reports/gst`, `/api/v1/reports/gst-summary` for GSTR-1 B2B/B2CS/HSN JSON/CSV & GSTR-3B summaries with CA verification disclaimer).
