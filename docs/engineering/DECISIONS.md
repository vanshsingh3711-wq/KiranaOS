# Architectural & Product Decisions Log: KiranaOS

Major decisions are recorded here with alternatives considered and explicit consequences. Do not silently reverse decisions without adding a superseding entry.

---

### DEC-001: Modular Monolith Architecture (Next.js App Router + PostgreSQL)
- **Context:** Independent Indian kirana stores require simple deployment on local PCs or modest servers, zero cloud runtime dependency for daily billing, and strict cross-module ACID transactions across sales, stock, credit, cashbook, and accounting.
- **Alternatives Considered:**
  1. Separate Express/Fastify backend + React SPA + message queue.
  2. Microservices per module (POS, Inventory, Accounting).
  3. Next.js App Router Modular Monolith with strict `src/modules/<domain>` service boundaries.
- **Selected Approach:** Next.js App Router Modular Monolith backed by PostgreSQL + Prisma.
- **Reasoning:** Enables single-process deployment, end-to-end TypeScript types, and single-DB ACID transactions (`prisma.$transaction`) without distributed saga/outbox failure complexity.
- **Consequences:** All modules share one codebase and PostgreSQL instance; strict folder/import discipline is required to prevent coupling between UI components and domain services.

---

### DEC-002: Internal Double-Entry General Ledger Paired with Sub-Ledgers
- **Context:** Module H mandates strict separation of revenue, cash collected, COGS, unsold inventory asset, GST output liability, receivables, payables, and owner withdrawals, plus trustworthy P&L without double-counting.
- **Alternatives Considered:**
  1. Ad-hoc SQL aggregation across Sales, Purchases, and Expenses tables at report time.
  2. Full user-configurable ERP accounting suite (custom COA builder, manual journal vouchers everywhere).
  3. Pre-seeded ~16-account Double-Entry General Ledger (`Account`, `JournalEntry`, `JournalLine`) automated behind simple shopkeeper workflows.
- **Selected Approach:** Automated pre-seeded Double-Entry GL paired with domain sub-ledgers (`StockMovement`, `CustomerLedgerEntry`, `SupplierLedgerEntry`, `CashbookEntry`).
- **Reasoning:** Ad-hoc report queries routinely drift and violate accounting rules (e.g., forgetting returns, double-counting credit repayments, or treating purchases as expenses). Automated balanced journals guarantee Trial Balance integrity (`Debits == Credits`) while hiding accounting complexity from the shopkeeper UI.
- **Consequences:** Every financial mutation service must post balanced journal lines inside its DB transaction and pass automated sub-ledger reconciliation checks.

---

### DEC-003: Perpetual Moving Weighted Average Cost (WAC) with `Decimal(16,6)` Unit Cost
- **Context:** Kirana stores sell both packaged FMCG items and loose bulk commodities (rice, dal, oil, sugar) where batches mix physically in bins, while Module H recommends WAC and Module C supports batch/expiry tracking.
- **Alternatives Considered:**
  1. Pure FIFO lot costing for all products (difficult for mixed loose bins and price updates).
  2. Last Purchase Price valuation (causes inaccurate historical COGS swings).
  3. Moving Weighted Average Cost (`Decimal(16,6)` per base unit) for inventory valuation & COGS, combined with FEFO/FIFO physical batch quantity tracking where `trackBatches` / `trackExpiry` is enabled.
- **Selected Approach:** Moving WAC (`Decimal(16,6)`) for COGS/valuation + FEFO/FIFO physical batch depletion when batch/expiry tracking is enabled.
- **Reasoning:** `Decimal(16,6)` avoids paise truncation on bulk-to-gram conversions (e.g., ₹2,250 / 50,000g = ₹0.045000/g). Moving WAC keeps COGS smooth and auditable for both loose and packaged kirana items, while `InventoryBatch` still protects against expired goods on shelves.
- **Consequences:** Purchase returns and sales returns must explicitly restore/adjust at documented unit cost (`unitCostAtSale` for sales returns, purchase cost for purchase returns), and zero-stock edge cases must guard against division by zero.

---

### DEC-004: Strict Non-Negative Stock Enforcement by Default
- **Context:** Allowing sales when `onHandQty < requestedQty` produces negative stock balances, breaks Moving WAC math, and hides unrecorded purchases or shrinkage.
- **Alternatives Considered:**
  1. Allow negative stock freely on POS.
  2. Block negative stock by default (`Store.allowNegativeStock = false`), providing a fast authorized Opening/Purchase entry path for unrecorded shelf items.
- **Selected Approach:** Block negative stock by default (`422 INSUFFICIENT_STOCK`), serialized with PostgreSQL row-level locking (`SELECT ... FOR UPDATE`).
- **Reasoning:** Protects inventory integrity and prevents silent negative stock corruption under concurrent checkouts.
- **Consequences:** Shopkeepers must record opening stock or purchases before selling; Store Settings retains `allowNegativeStock` flag if a store explicitly opts into negative override rules later (requires documented provisional costing rules before enabling).

---

### DEC-005: Explicit Base-Unit Stock Ledger & ProductUnit Conversions
- **Context:** Indian kirana stores routinely buy in Cartons/Boxes/kg/L and sell in pieces/packets/grams/ml.
- **Alternatives Considered:**
  1. Store separate SKUs for Carton vs Piece (fragments inventory counts).
  2. Store every `StockMovement` and `InventoryBalance` in one immutable `baseUnit` (`Decimal(14,3)`), with explicit `ProductUnit` conversion factors (`factorToBase > 0`).
- **Selected Approach:** Single immutable `baseUnitId` per product once movements exist; `ProductUnit` defines purchase, default sale, and optional alternate pack conversions.
- **Reasoning:** Guarantees stock ledger consistency and prevents retroactive unit conversion edits from corrupting past sales or purchases (since every transaction line snapshots `conversionFactor`).
- **Consequences:** Setting the smallest selling unit (`g`, `ml`, `pcs`, `pkt`) as `baseUnit` is recommended during product creation and clearly guided in the UI.

---

### DEC-006: Tax-Inclusive MRP Default & Configurable Store GST Registration Mode
- **Context:** Most Indian kirana packaged goods sell at MRP inclusive of GST, and small kirana stores may be GST-unregistered, under the Composition Scheme, or Regular GST-registered.
- **Alternatives Considered:**
  1. Assume all stores charge exclusive GST on top of item price.
  2. Support per-product `taxMode: INCLUSIVE | EXCLUSIVE` (default `INCLUSIVE`) + store-level `gstRegistrationType: UNREGISTERED | COMPOSITION | REGULAR`.
- **Selected Approach:** Configurable store GST mode + per-product inclusive/exclusive tax mode using `ROUND_HALF_UP` decimal arithmetic.
- **Reasoning:** Prevents artificially inflating MRP prices at checkout and avoids misrepresenting unregistered/composition bills as tax invoices.
- **Consequences:** Statutory GST portal filings (GSTR-1/3B, e-Invoice/IRN) remain explicitly outside MVP scope.

---

### DEC-007: Reversal & Compensating Documents Instead of Deletion
- **Context:** Module L prohibits silent deletion of financial transactions.
- **Alternatives Considered:**
  1. Allow editing or deleting recent bills/expenses.
  2. Immutable records; completed sales, purchases, expenses, and payments can only be reversed via `CANCELLED`/`VOIDED` compensating entries or `SalesReturn`/`PurchaseReturn` documents.
- **Selected Approach:** Zero destructive deletes on completed financial/inventory records (`ON DELETE RESTRICT` + compensating reversal workflows + `AuditLog`). Only `HELD` bills and `DRAFT` stock counts/POs may be discarded before posting.
- **Consequences:** Complete auditability for shop owners; UI must make "Cancel Bill" and "Return Item" clean and painless so staff don't feel blocked.

---

### DEC-008: Local-First Single-Store Deployment with Multi-Store `storeId` Boundary
- **Context:** Shop counters face intermittent internet, while future growth may include multiple branches.
- **Alternatives Considered:**
  1. Cloud-only SaaS DB + complex offline CRDT sync in MVP.
  2. Local counter/LAN Node.js + PostgreSQL deployment with `storeId` on every core table, `localStorage` draft POS cart resilience, and idempotency keys—deferring multi-device offline sync queue to Phase 3.
- **Selected Approach:** Local-first single-store deployment with `storeId` multi-store readiness and deferred disconnected sync.
- **Reasoning:** Gives real shop counter reliability without cloud dependency while keeping the codebase free of fragile untested sync conflict bugs.
- **Consequences:** We explicitly document that disconnected multi-device offline sync is NOT part of MVP (`NFR-007`).

---

### DEC-009: Lightweight Typed JSON Localization (`en`, `hi`, `mr`)
- **Context:** Initial interface languages are English, Hindi, and Marathi, with Indian number formatting (`en-IN`) and configurable store timezone (`Asia/Kolkata`).
- **Alternatives Considered:**
  1. Hardcode English strings and retrofit i18n later.
  2. Heavy external SaaS translation SDK.
  3. Built-in typed JSON dictionary catalogs (`en`, `hi`, `mr`) + `Intl.NumberFormat('en-IN')` + localized error code mapping.
- **Selected Approach:** Built-in typed JSON catalogs and structured backend error codes (`INSUFFICIENT_STOCK`, etc.) translated at the presentation layer.
- **Reasoning:** Works 100% offline with zero bundle bloat or external API latency, and guarantees business logic never hardcodes UI language text.
- **Consequences:** Every UI label added in Phases 1–10 must define keys in `en`, `hi`, and `mr` catalogs (verified before Phase 11 completion).

---

### DEC-010: Development Environment Tooling Observation (Stage One Inspection)
- **Context:** Inspection of `/home/vansh/Documents/business/kirana_os` and host system showed `node v24.20.0`, `npm 11.19.0`, `pnpm 12.14.0`, `git`, and `python3` available, whereas `docker`, `docker compose`, and `psql` are **not currently installed on PATH**.
- **Alternatives Considered:**
  1. Switch default database from PostgreSQL to SQLite for ease of setup.
  2. Keep PostgreSQL as required by the specification (`docker-compose.yml` + native Postgres support) and flag DB runtime installation as an explicit Phase 0 prerequisite.
- **Selected Approach:** Retain **PostgreSQL 16+** as the sole database engine (SQLite lacks `SELECT ... FOR UPDATE` row-level concurrency locking and native `DECIMAL` precision guarantees).
- **Reasoning:** Changing DB engine weakens financial precision and concurrency safety; better to surface missing Docker/Postgres cleanly before starting Phase 0.
- **Consequences:** Before executing Phase 0 database migration tasks (`TASK-002`), Docker Engine + Compose or native PostgreSQL 16 must be installed/accessible on the workstation.

---

### DEC-011: Purchase Cost Capitalization (Freight & Non-Creditable GST)
- **Context:** Purchase invoices often carry distributor freight charges, and unregistered or Composition-scheme kirana stores cannot claim GST Input Tax Credit (`Account 1400`).
- **Alternatives Considered:**
  1. Always book purchase GST to `1400 GST Input Tax Credit` and ignore freight in item unit cost.
  2. Capitalize purchase-invoice `freightCharges` proportionally across line items into `Inventory Asset` (`effectiveBaseUnitCost`), and capitalize supplier GST into `Inventory Asset` whenever `Store.gstRegistrationType !== 'REGULAR'`.
- **Selected Approach:** Proportional freight capitalization on Purchase Invoices + conditional GST input credit (`1400` only for `REGULAR` GST stores; capitalized into cost for `UNREGISTERED`/`COMPOSITION` stores). Standalone transport paid separately to a carrier is logged under Operating Expenses (`Transportation`).
- **Reasoning:** Ensures Moving WAC and COGS reflect true landed cost of goods without creating phantom GST tax assets for unregistered shops.
- **Consequences:** Purchase calculation tests must assert both `REGULAR` and `UNREGISTERED/COMPOSITION` journal distributions and 1-paise rounding absorption on freight allocation.

---

### DEC-012: Paper-to-Digital Opening Balances for Customers & Suppliers
- **Context:** Existing kirana stores migrating from paper registers start with pre-existing customer *Udhaar* and supplier payables.
- **Alternatives Considered:**
  1. Require shopkeepers to enter dummy historical sales/purchases.
  2. Support optional explicit Day-1 `OPENING_BALANCE_DEBIT` / `OPENING_BALANCE_CREDIT` entries on Customer/Supplier onboarding backed by `3000 Owner Capital / Opening Equity`.
- **Selected Approach:** Explicit Opening Balance support on Customer and Supplier creation (idempotent, audit-logged, balanced against Account `3000`).
- **Reasoning:** Prevents polluting Sales Revenue or Inventory/Purchases with fake migration transactions while keeping `Accounts Receivable (1200)` and `Accounts Payable (2000)` reconcilable from day one.
- **Consequences:** Opening balances are flagged distinctly in customer/supplier ledgers and excluded from P&L revenue/COGS reports.

---

### DEC-013: 60:30:10 Fintech Color System (`#F4F7FA` / `#172B4D` / `#16B8A6`)
- **Context:** The application must feel clean, modern, and trustworthy for daily counter and financial workflows while preserving high readability across desktop and budget Android screens.
- **Selected Approach:** Standardize all UI surfaces on a 60:30:10 color ratio: 60% Cool White (`#F4F7FA` canvas/content), 30% Midnight Blue (`#172B4D` sidebar/navigation/headings/primary text), and 10% Electric Teal (`#16B8A6` primary CTAs, active states, focus rings, highlights), pairing `#16B8A6` button backgrounds with `#172B4D` text to maintain WCAG AA contrast.
- **Consequences:** All shared UI components, dashboard charts, POS buttons, and responsive shells inherit centralized CSS custom properties in `src/app/globals.css`.

---

### DEC-014: User-Space PostgreSQL via `prisma dev` (No Docker Required)
- **Context:** Docker is excluded from the development workstation per user preference, while KiranaOS requires genuine PostgreSQL 16+ row-level locking and `DECIMAL` semantics.
- **Selected Approach:** Provision isolated local PostgreSQL instances (`kiranaos` on port `51214` and `kiranaos_test` on port `51217`) via `prisma dev` (`pnpm db:start` / `pnpm db:stop`) alongside standard `DATABASE_URL` / `DATABASE_URL_TEST` support for native PostgreSQL installations in production.
- **Consequences:** Development and real PostgreSQL integration tests run cleanly in user-space with zero Docker dependency while preserving full PostgreSQL compatibility.
