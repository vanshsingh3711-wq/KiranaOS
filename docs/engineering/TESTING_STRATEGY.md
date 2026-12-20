# Testing Strategy: KiranaOS

**Philosophy:** Financial and inventory bugs erode shopkeeper trust immediately. Automated tests must verify mathematical invariants, transactional rollbacks, permission enforcement, and real multi-step workflows—not merely UI rendering or mocked happy paths.

---

## 1. Test Pyramid & Tooling

| Layer | Tooling | Scope & Execution Speed | Target Coverage |
| :--- | :--- | :--- | :--- |
| **Unit Tests** | **Vitest** | Pure domain math: Decimal rounding, GST inclusive/exclusive splits, unit conversion factors, Moving WAC formula, credit limit checks, CSV escaping. Runs in < 2s without DB. | 100% of pure math & validation helpers |
| **Integration Tests** | **Vitest + PostgreSQL (Dedicated Test DB)** | Full Prisma service & API route handler tests executing real SQL transactions against a test Postgres database: stock locking, double-entry GL balance, sub-ledger reconciliation, idempotency, RBAC, rollback on failure. | Every critical business workflow & failure case |
| **Database & Migration Tests** | **Prisma Migrate + Integrity Script** | Clean schema push/migrate on empty test DB, seed execution, and `verifyIntegrity(storeId)` assertion suite. | Every schema change |
| **End-to-End (E2E) Browser Tests** | **Playwright** | Real browser tests across login, owner onboarding, product creation, purchase receipt, POS split checkout, Udhaar repayment, expense, daily closing, and P&L check on desktop & mobile viewports. | All core user journeys |
| **Static Checks** | **TypeScript (`tsc --noEmit`), ESLint, Prettier** | Strict type checking and lint cleanliness enforced on every task before completion. | 0 errors |

*Environment Note:* Integration and E2E tests run strictly against an isolated `DATABASE_URL` (`kiranaos_test`)—never resetting a production or development shop database.

---

## 2. Critical Focus Areas

### 2.1 Financial Calculation & Accounting Tests
Must assert exact paise (`Decimal(14,2)`) and 6-decimal unit cost (`Decimal(16,6)`) correctness:
1. **GST Inclusive vs Exclusive Calculation:**
   - ₹100 MRP inclusive of 18% GST -> Taxable = `₹84.75`, Tax = `₹15.25`, Total = `₹100.00`.
   - ₹100 rate exclusive of 5% GST -> Taxable = `₹100.00`, Tax = `₹5.00`, Total = `₹105.00`.
   - Unregistered / Composition store -> Output GST = `₹0.00`.
2. **Moving Weighted Average Cost (WAC):**
   - Buy 10 pcs @ ₹20.00 (WAC = ₹20.000000) -> Buy 10 pcs @ ₹24.00 -> New WAC = `₹22.000000`, Inventory Asset = `₹440.00`.
   - Bulk-to-loose: Buy 50 kg Rice (`50,000 g`) @ ₹2,250.00 -> WAC = `₹0.045000/g`; sell `500 g` -> COGS = `₹22.50` exact.
3. **Accounting Rules Matrix:**
   - Purchase receipt increases Inventory Asset & Payable; P&L COGS & Expenses stay `0.00`.
   - Credit sale recognizes Net Revenue & COGS today and debits Accounts Receivable.
   - Subsequent customer Udhaar repayment credits Accounts Receivable & increases Cash/Bank; Revenue stays unchanged (`0` double-counting).
   - Owner withdrawal debits Owner Drawings; Operating Expenses & Net Profit remain unchanged.
   - **Trial Balance Assertion:** After every test sequence, `SUM(JournalLine.debit) === SUM(JournalLine.credit)` and all 7 reconciliation invariants pass.

### 2.2 Inventory Consistency & Concurrency Tests
1. **Ledger Reconciliation:** `InventoryBalance.onHandQty` equals `SUM(StockMovement.quantityDelta)` across inward, sales, returns, voids, adjustments, and stock counts.
2. **Unit Locking:** Attempting to change `baseUnitId` after at least one `StockMovement` exists fails with `422 UNIT_LOCKED`.
3. **Batch FEFO/FIFO Allocation:** Two batches expiring `2027-01-10` (qty 3) and `2027-02-15` (qty 5): selling 4 pcs deducts 3 from earlier expiry batch and 1 from second batch, writing two linked `StockMovement` rows.
4. **Negative Stock & Concurrency Race Test:** With 5 pcs in stock, fire two concurrent `POST /api/v1/sales` calls requesting 3 pcs each via `Promise.all`. Verify **exactly 1 succeeds** (`201`) and **1 rolls back cleanly** (`422 INSUFFICIENT_STOCK`), leaving `onHandQty = 2.000`.

### 2.3 Transaction Rollback & Idempotency Tests
1. **Failure Injection / Atomic Rollback:**
   - Simulate failure midway through a sale (e.g., item 2 out of stock, or credit limit exceeded after item 1 check) -> verify zero rows inserted into `Sale`, `StockMovement`, `CashbookEntry`, `CustomerLedgerEntry`, and `JournalEntry`.
   - Attempt to return more quantity than `(sold - previouslyReturned)` -> fails `422 RETURN_QTY_EXCEEDED`, zero partial DB mutations.
2. **Idempotency Replay & Conflict:**
   - Re-sending `POST /api/v1/sales` with identical `Idempotency-Key` + identical body returns cached `201` with `X-Idempotent-Replay: true` and creates **only 1** sale & stock movement.
   - Re-sending same `Idempotency-Key` with altered cart/amount returns `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.

### 2.4 Authentication & RBAC Permission Matrix Tests
1. **Bootstrap Lockout:** `POST /api/v1/bootstrap/owner` succeeds once when DB has 0 users and returns `403/409` on any subsequent call.
2. **Unauthenticated Access:** All `/api/v1/*` protected endpoints return `401` without valid session cookie (or after logout/revocation).
3. **Role Enforcement Matrix:** Explicitly test restricted actions per role:
   - `CASHIER` calling `POST /api/v1/sales/:id/void`, `POST /api/v1/inventory/adjustments`, `GET /api/v1/reports/pnl`, or `GET /api/v1/staff` -> `403 FORBIDDEN`.
   - `CASHIER` fetching `GET /api/v1/products` -> succeeds (`200`) with cost/WAC fields stripped.
   - `INVENTORY_MANAGER` calling `POST /api/v1/sales` or `POST /api/v1/cash-register/close` -> `403 FORBIDDEN`.
   - Disabled user (`isActive = false`) -> existing sessions immediately invalidated (`401`).

### 2.5 Edge Cases Checklist
- Zero-quantity or negative-quantity inputs rejected by Zod.
- Splitting ₹100.00 across 3 items or 33.33% discount rounding checked so `SUM(lineTotals) - billDiscount === grandTotal` with zero 1-paise orphan mismatch.
- Voiding a sale that already has a partial `SalesReturn` -> explicitly blocked (`422`) or handled cleanly via remaining balance rules (documented: disallow void once partial return exists; require return of remaining items!).
- Closing a Cash Register when `HELD` bills exist -> warns/blocks unless explicitly acknowledged or discarded.
- CSV injection neutralization (`=`, `+`, `-`, `@` prefix escaping) + UTF-8 BOM for Hindi/Marathi/₹ rendering.

---

## 3. Regression & CI Verification Gate per Task

Before marking any Roadmap task `DONE`:
1. `pnpm typecheck` (`tsc --noEmit`) passes with 0 errors.
2. `pnpm lint` passes with 0 errors.
3. All unit + integration tests relevant to touched and dependent modules pass against Postgres test DB.
4. For UI-facing phases, Playwright smoke/E2E flow runs and passes on headless Chromium.
5. `progress.md` records exact test commands run and actual observed results.
