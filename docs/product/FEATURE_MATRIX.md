# Feature Matrix: KiranaOS

**Classification Legend:**
- **MVP:** Included in Release 1 (Build Phases 0–11) — required for complete single-store production launch.
- **Phase 2:** High-value operational enhancements immediately following core stability (Build Phase 12A).
- **Phase 3:** Hardware, offline-sync, and intelligence extensions (Build Phase 12B).
- **Future:** Multi-store, SaaS, and statutory integrations (Build Phase 12C).

**Priority Legend:** `P0` (Critical / Core Integrity) · `P1` (High / Essential Daily Ops) · `P2` (Medium / Useful Analytics & UX) · `P3` (Low / Future Value-Add)  
**Status Legend:** `PLANNED` · `IN_PROGRESS` · `DONE` · `DEFERRED`

---

## 1. Foundation, Auth, Store & Localization

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-001 | Project Foundation, Next.js + Prisma + Postgres Setup | NFR-001, NFR-006 | MVP | Phase 0 | P0 | None | PLANNED | App builds strictly (`tsc --noEmit`), connects to Postgres, runs migrations, displays health endpoint `/api/health`. |
| FM-002 | Decimal-Safe Math, Logger, Error & Idempotency Core | NFR-003, NFR-004 | MVP | Phase 0 | P0 | FM-001 | PLANNED | `Decimal` helpers tested; structured error envelope with domain codes; idempotency wrapper deduplicates identical `Idempotency-Key` requests. |
| FM-003 | Initial Owner Bootstrap & Secure Auth (Login/Logout/Session) | STF-001, SEC-002 | MVP | Phase 1 | P0 | FM-001 | PLANNED | Owner setup allowed only when user count = 0; password hashed via Argon2id; HTTP-only session cookie verified server-side; login rate limiting active. |
| FM-004 | Role-Based Access Control (4 Roles + Backend Guards) | STF-002, SEC-002 | MVP | Phase 1, 10 | P0 | FM-003 | PLANNED | `OWNER`, `MANAGER`, `CASHIER`, `INVENTORY_MANAGER` enforced on every API route & Server Action; unauthorized calls return `403`. |
| FM-005 | Store Profile, GST Registration Mode & Operational Settings | STR-001 | MVP | Phase 1 | P0 | FM-003 | PLANNED | Store name, address, phone, GSTIN, registration type (`UNREGISTERED`/`COMPOSITION`/`REGULAR`), currency `INR`, timezone `Asia/Kolkata` persisted & configurable. |
| FM-006 | Multi-Language UI Localization (`en`, `hi`, `mr`) + `en-IN` Format | LOC-001, LOC-002 | MVP | Phase 0, 11 | P1 | FM-001, FM-005 | PLANNED | Users switch language between English, Hindi, and Marathi; ₹ formatting (`₹1,23,456.00`) and IST timestamps render consistently across pages. |

---

## 2. Products & Inventory Engine

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-010 | Category & Subcategory Management | PROD-001 | MVP | Phase 2 | P1 | FM-005 | PLANNED | Hierarchical category CRUD with duplicate check per store and active/inactive toggle. |
| FM-011 | Product Master CRUD (SKU, Barcode, MRP, Prices, GST, HSN) | PROD-001, PROD-002 | MVP | Phase 2 | P0 | FM-010 | PLANNED | Create/edit/deactivate products; unique SKU & barcode validation per store; price edits generate `AuditLog`. |
| FM-012 | Explicit Unit of Measure & Multi-Unit Conversion Engine | PROD-003 | MVP | Phase 2 | P0 | FM-011 | PLANNED | Supports base, purchase, and sale units (Carton→Pcs, Box→Packets, kg→g, L→ml); validates factor > 0; locks baseUnit once stock movements exist. |
| FM-013 | Immutable Stock Movement Ledger & Balance Projection | INV-001, INV-002 | MVP | Phase 3 | P0 | FM-011, FM-012 | PLANNED | Every stock change appends `StockMovement`; `InventoryBalance.onHandQty` updates atomically and reconciles 100% with `SUM(quantityDelta)`. |
| FM-014 | Opening Stock Entry with Initial Valuation | INV-003 | MVP | Phase 3 | P0 | FM-013 | PLANNED | Records initial stock qty + unit cost; posts `OPENING_STOCK` movement and balanced equity/inventory journal entry. |
| FM-015 | Batch & Expiry Tracking with FEFO/FIFO Allocation | INV-004 | MVP | Phase 3 | P0 | FM-013 | PLANNED | Batch-enabled items record `batchNumber` & `expiryDate` on receipt; outward deductions consume earliest expiry (FEFO) then earliest receipt (FIFO). |
| FM-016 | Stock Adjustments, Damage & Expiry Write-Offs | INV-006, SEC-001 | MVP | Phase 3 | P0 | FM-013 | PLANNED | Requires reason code & Manager/Owner role; deducts stock at WAC; posts shrinkage expense to GL and logs `AuditLog`. |
| FM-017 | Physical Stock Count & Reconciliation Workflow | INV-007 | MVP | Phase 3 | P0 | FM-013, FM-016 | PLANNED | Open count session, input physical quantities, review variance preview, approve to post `STOCK_COUNT_GAIN/LOSS` movements atomically. |
| FM-018 | Low-Stock, Expiring, Fast/Slow/Dead-Stock Views | INV-008 | MVP | Phase 3, 9 | P1 | FM-013, FM-015 | PLANNED | Live queries identify stock ≤ minStock, batches expiring within threshold/expired, and items with zero sales in N days. |

---

## 3. Suppliers & Purchases

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-020 | Supplier Profile & Ledger Management | SUP-001, SUP-005 | MVP | Phase 4 | P0 | FM-005 | PLANNED | CRUD for suppliers with optional GSTIN & credit days; append-only `SupplierLedgerEntry` reflects purchases, payments, and returns accurately. |
| FM-021 | Purchase Orders (PO) Workflow | SUP-002 | MVP | Phase 4 | P1 | FM-020, FM-011 | PLANNED | Create/issue/cancel POs without affecting stock or accounting until goods receipt occurs. |
| FM-022 | Purchase Invoice / Goods Receipt & WAC Recalculation | SUP-003, SUP-004 | MVP | Phase 4 | P0 | FM-013, FM-015, FM-020 | PLANNED | Receiving stock adds `PURCHASE_IN` movements, updates Moving WAC `(existingVal + inwardVal) / totalQty`, updates supplier payable, and posts GL asset/liability entries. |
| FM-023 | Partial & Full Supplier Payment Recording | SUP-005 | MVP | Phase 4 | P0 | FM-020, FM-022 | PLANNED | Records Cash/UPI/Bank payments against supplier balance or invoice; reduces `Accounts Payable` and posts Cashbook/Bank outflow. |
| FM-024 | Purchase Returns (Debit Notes) | SUP-006 | MVP | Phase 4 | P0 | FM-022 | PLANNED | Validates returnable qty; deducts `PURCHASE_RETURN` stock; reduces supplier payable and posts reversal GL entries. |

---

## 4. POS, Sales, Customers & Udhaar

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-030 | High-Speed POS UI (Search, USB Barcode Wedge, Cart, Discounts) | POS-001, POS-002 | MVP | Phase 5 | P0 | FM-011, FM-012 | PLANNED | Scan barcode or type 2+ chars to add/increment item; switch sale unit; edit qty/discount via keyboard; local cart draft persists across refresh. |
| FM-031 | GST Calculation Engine (Inclusive/Exclusive + Store Mode) | POS-003 | MVP | Phase 5 | P0 | FM-005, FM-011 | PLANNED | Computes taxable value & GST amount accurately with `Decimal` half-up rounding; GST collected posts to liability, never revenue. |
| FM-032 | Multi-Mode & Split Payment Checkout (Cash/UPI/Card/Udhaar) | POS-004, POS-005 | MVP | Phase 5 | P0 | FM-013, FM-030, FM-031 | PLANNED | Supports walk-in or registered customer; requires customer + credit limit check if credit > 0; deducts stock, records COGS, Cashbook, and GL atomically. |
| FM-033 | Hold & Resume Bills | POS-006 | MVP | Phase 5 | P1 | FM-030 | PLANNED | Saves `HELD` bill server-side without deducting stock; resuming re-validates live stock & prices before checkout. |
| FM-034 | Printable Receipt Generation & Transaction History | POS-007 | MVP | Phase 5 | P0 | FM-032 | PLANNED | Sequential invoice number; clean print stylesheet for A4/80mm thermal browser print; searchable history list. |
| FM-035 | Bill Cancellation (Reversal) Workflow | POS-008, SEC-003 | MVP | Phase 5 | P0 | FM-032 | PLANNED | Requires Manager/Owner + reason; sets status `CANCELLED`; posts compensating stock, cashbook/receivable, and GL reversals; logs `AuditLog`. |
| FM-036 | Sales Returns & Exchanges | POS-009 | MVP | Phase 5 | P0 | FM-032 | PLANNED | Prevents returning more than sold minus prior returns; restores stock at original `unitCostAtSale`; refunds cash/UPI/receivable or settles exchange. |
| FM-037 | Customer Profiles & Udhaar Ledger | CUS-001, CUS-002, CUS-003 | MVP | Phase 6 | P0 | FM-005, FM-032 | PLANNED | Customer CRUD with optional phone, credit limit, and append-only ledger; enforces credit limit on POS credit sales. |
| FM-038 | Customer Partial/Full Repayments & Statements | CUS-004, CUS-005 | MVP | Phase 6 | P0 | FM-037 | PLANNED | Repayment reduces receivable & creates Cashbook/UPI inflow without generating sales revenue; ageing overdue report + CSV statement + WhatsApp text copy. |

---

## 5. Expenses, Cashbook, Financial Engine & Dashboard

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-040 | Expense Categories & Operating Expense Recording | EXP-001, EXP-002, EXP-004 | MVP | Phase 7 | P0 | FM-005 | PLANNED | Record categorized expenses with payment method & receipt ref; posts GL Expense & Cashbook/Bank outflow; void-only corrections with audit log. |
| FM-041 | Owner Drawings & Capital Injection Workflows | EXP-003 | MVP | Phase 7 | P0 | FM-005 | PLANNED | Separate UI & endpoints for owner cash/bank withdrawals and capital deposits; never mixed into P&L operating expenses. |
| FM-042 | Daily Cash Register Session, Cashbook & Reconciliation | FIN-003, STR-002 | MVP | Phase 7, 10 | P0 | FM-032, FM-040, FM-041 | PLANNED | Open day with opening cash; track all cash inflows/outflows; close day with physical cash count and explicit `Cash Over/Short` variance posting. |
| FM-043 | Double-Entry GL Engine, COGS & Financial Reconciliation | FIN-001, FIN-002, FIN-005 | MVP | Phase 8 | P0 | FM-013, FM-022, FM-032, FM-040 | PLANNED | Every financial event creates balanced `JournalEntry`; automated check verifies Trial Balance = 0 and GL balances match Cashbook, AR, AP, Inventory sub-ledgers. |
| FM-044 | Management Profit & Loss (P&L) & Period Comparisons | FIN-005 | MVP | Phase 8 | P0 | FM-043 | PLANNED | Computes Net Sales, COGS, Gross Profit, Expenses, Shrinkage, Net Operating Profit across custom date ranges and prior-period comparison. |
| FM-045 | Business Dashboard (KPIs, Alerts, Recharts Trends) | DASH-001..006 | MVP | Phase 9 | P0 | FM-018, FM-043, FM-044 | PLANNED | Live date-filtered KPI cards clearly separating Revenue, Cash, Gross Profit, Net Profit, Receivables, Payables, Inventory Value + charts + alerts. |
| FM-046 | Operational & Financial Reports + CSV Exports | REP-001, REP-002 | MVP | Phase 9 | P1 | FM-044 | PLANNED | All 13 core report views with date/entity filters and UTF-8 BOM CSV download endpoints. |

---

## 6. Staff Operations, Audit & Production Readiness

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-050 | Staff Account Management & Activity Reports | STF-001, STF-003 | MVP | Phase 10 | P1 | FM-003, FM-004 | PLANNED | Owner manages staff accounts, resets passwords, disables access, views cashier-wise sales & login history. |
| FM-051 | Centralized Audit Log Viewer | SEC-001 | MVP | Phase 10 | P0 | FM-004 | PLANNED | Filterable read-only log of all sensitive actions (`PRICE_CHANGE`, `STOCK_ADJUST`, `SALE_VOID`, `CREDIT_LIMIT`, `CLOSING_VARIANCE`) with before/after JSON. |
| FM-052 | Automated Backup/Restore Scripts & Production Hardening | NFR-005, NFR-006 | MVP | Phase 11 | P0 | All MVP Phases | PLANNED | Tested `pg_dump` backup + restore verification script, DB index verification, full Playwright E2E suite passing, deployment docs complete. |

---

## 7. Phase 2, Phase 3 & Future Extensions

| Feature ID | Feature Name | PRD Ref | Release Tier | Build Phase | Priority | Dependencies | Status | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| FM-060 | PDF & Native Excel (`.xlsx`) Report Exports | REP-002 | Phase 2 | Phase 12A | P2 | FM-046 | DEFERRED | Generate formatted PDF invoices/P&L and multi-sheet `.xlsx` workbooks server-side. |
| FM-061 | WhatsApp Bill Sharing & Udhaar Reminder Integration | Module M | Phase 2 | Phase 12A | P2 | FM-034, FM-038 | DEFERRED | Adapter for WhatsApp Business API / click-to-send receipt PDF & overdue reminder templates with delivery status log. |
| FM-062 | Direct Thermal ESC/POS Printer & Barcode Label Printing | Module M | Phase 2 | Phase 12A | P2 | FM-034 | DEFERRED | Local print bridge / WebUSB / ESC-POS command emitter for 58mm/80mm thermal printers and adhesive barcode labels. |
| FM-063 | Smart Restocking Suggestions & Expiry Markdown Engine | Module M | Phase 2 | Phase 12A | P2 | FM-018, FM-046 | DEFERRED | Reorder quantities computed from 30/60-day velocity & supplier lead time; expiring batch discount suggestions. |
| FM-070 | Offline POS Queue & Conflict-Safe Multi-Device Sync | NFR-007 | Phase 3 | Phase 12B | P2 | FM-032, FM-052 | DEFERRED | IndexedDB offline sale queue with deterministic conflict resolution for stock shortages & credit limit breaches. |
| FM-071 | AI / OCR Supplier Purchase Invoice Digitization | Module M | Phase 3 | Phase 12B | P2 | FM-022 | DEFERRED | Upload photo/PDF of distributor bill, extract line items/GST/batch/expiry into Purchase Receipt draft for human verification. |
| FM-072 | Weighing Scale Serial/USB Bridge & Demand Forecasting | Module M | Phase 3 | Phase 12B | P3 | FM-030, FM-063 | DEFERRED | Live weight capture for loose items at POS; seasonal demand forecasting models. |
| FM-080 | Multi-Store Hub, Consolidated P&L & Inter-Store Transfers | Module M | Future | Phase 12C | P3 | FM-052 | DEFERRED | Tenant switcher across multiple `Store` entities under one `Business`, inter-store stock transfers, consolidated reporting. |
| FM-081 | Multi-Tenant SaaS Billing, CCTV Loss Prevention & GST E-Invoicing | Module M | Future | Phase 12C | P3 | FM-080 | DEFERRED | Subscription management, POS-to-CCTV event timestamp correlation, verified GST portal API integration. |
