# Product Requirements Document (PRD): KiranaOS

**Document Status:** Draft v1.0 (Stage One Specification)  
**Product Name:** KiranaOS *(configurable via `NEXT_PUBLIC_APP_NAME` / Store Profile)*  
**Target Market:** Independent Indian Kirana Stores & Small Grocery Retailers  
**Primary Currency & Locale:** INR (`₹`, Indian numbering `en-IN`), Initial Languages: English (`en`), Hindi (`hi`), Marathi (`mr`)  

---

## 1. Product Vision

KiranaOS is a practical, financially accurate, single-store-first retail business management system built specifically for independent Indian kirana stores and small grocery retailers. It replaces fragmented paper *khata* notebooks, pocket calculators, WhatsApp notes, and ad-hoc spreadsheets with one fast, auditable system covering daily POS billing, unit-flexible inventory control, *Udhaar* (customer credit), supplier payables, operating expenses, cashbook reconciliation, and trustworthy Profit & Loss reporting.

Unlike bloated enterprise ERPs or toy billing apps, KiranaOS is optimized for counter speed by non-technical shopkeepers while maintaining strict double-entry accounting and an immutable stock movement ledger underneath.

---

## 2. Problem Statement

Independent kirana shop owners routinely face five operational blind spots:
1. **Billing vs. Profit Confusion:** Owners see total cash in the *galla* (cash drawer) or daily sales volume, but cannot distinguish **Revenue**, **Cash Collected**, **Gross Profit**, and **Net Operating Profit**—especially when selling on *Udhaar* or buying bulk stock on supplier credit.
2. **Unit & Packaging Complexity:** Kirana stores buy in cartons/sacks/boxes (`1 carton = 24 pcs`, `50 kg sack`) and sell in pieces, packets, grams, or millilitres (`250 g`, `500 ml`). Standard billing tools fail at explicit unit conversions, causing broken stock counts and wrong cost calculations.
3. **Silent Inventory Shrinkage & Expiry Loss:** Without an immutable stock movement ledger, damaged packets, expired dairy/snacks, and billing errors vanish silently.
4. **Disconnected *Udhaar* & Supplier Ledgers:** Credit sales and partial repayments in paper registers often get missed, miscalculated, or accidentally counted as fresh sales when repaid.
5. **Unreliable Connectivity & Multi-User Risk:** Shop counters cannot halt billing because internet drops or external SaaS APIs fail, and owners need role-based controls so cashiers cannot silently delete bills or view sensitive purchase margins.

---

## 3. Target Users & Personas

### 3.1 Persona 1: Ramesh — Store Owner (`OWNER`)
- **Profile:** Runs a neighborhood kirana store doing ₹25,000–₹80,000/day across 1,500–4,000 SKUs. Uses an Android phone and a counter laptop/desktop. Comfortable with Hindi/Marathi/English.
- **Goals:** Know true daily/monthly profit, track *Udhaar* owed by regulars, track supplier dues, reconcile counter cash every night, catch expired/damaged stock losses, and prevent staff manipulation.
- **Pain Points:** Confusing accounting software, slow billing queues during morning/evening rush, discrepancies between physical cash and expected sales.

### 3.2 Persona 2: Priya / Suresh — Shop Manager (`MANAGER`)
- **Profile:** Senior trusted family member or salaried manager handling purchasing, stock counts, returns, and daily shift closings.
- **Goals:** Enter supplier purchase bills accurately with batch/expiry dates, verify physical stock counts, approve customer returns/bill cancellations, and monitor low-stock alerts.
- **Pain Points:** Re-calculating loose/carton conversions manually; tracking partial supplier invoice payments.

### 3.3 Persona 3: Amit — Counter Cashier (`CASHIER`)
- **Profile:** Operates the POS counter during peak hours using barcode scanner + keyboard/mouse or tablet.
- **Goals:** Scan or search items in seconds, accept split payments (Cash + UPI + Udhaar), hold a bill when a customer goes to grab one more item, and print/show receipt quickly.
- **Restrictions:** Must not permanently delete bills, adjust stock arbitrarily, or view confidential wholesale margins/P&L if restricted.

### 3.4 Persona 4: Vikram — Inventory & Receiving Clerk (`INVENTORY_MANAGER`)
- **Profile:** Manages inward stock deliveries from distributors, shelf replenishment, damage write-offs, and cycle counts.
- **Goals:** Record goods receipt quickly, log damaged/expired items with reason codes, and audit stock variances.
- **Restrictions:** Should not access POS cash drawer reconciliations, expenses, or financial P&L reports.

---

## 4. Core Product Principles

1. **Speed Over Ceremonial UI:** POS checkout requires minimal clicks and supports full keyboard navigation + barcode scanner wedge input.
2. **Immutable Stock Ledger:** Current stock is always backed by append-only `StockMovement` records; silent stock edits are forbidden.
3. **Auditable Double-Entry Financial Integrity:** Every financial transaction uses decimal-safe arithmetic (`Decimal`), idempotency keys, and reversal/correction entries instead of destructive deletes.
4. **Clear Financial Distinctions:** Revenue ≠ Cash Collected ≠ Gross Profit ≠ Net Operating Profit; Inventory purchases ≠ COGS; Owner drawings ≠ Operating Expenses; GST collected ≠ Revenue; Udhaar repayments ≠ Sales.
5. **Local-First Reliability:** Core workflows operate inside a self-contained modular monolith with local PostgreSQL (supporting shop LAN access) and zero dependency on external cloud APIs.
6. **Multi-Store Ready Core:** All core business entities carry explicit `storeId` ownership boundaries so future multi-store support requires no core rewrite.
7. **Zero Fake Functionality:** No hardcoded metrics, mock charts, or placeholder business logic shipped in working screens.

---

## 5. Functional Requirements

### Module A: Dashboard (`DASH`)
- **DASH-001:** Display today's/filtered period **Net Sales Revenue** (tax-exclusive revenue recognized from completed sales minus returns), **Gross Profit** (Net Sales Revenue − COGS), **Total Operating Expenses**, and **Estimated Net Operating Profit** (Gross Profit − Operating Expenses − Inventory Shrinkage/Loss) with explicit formulas/tooltips distinguishing each metric.
- **DASH-002:** Display payment collection breakdown for the selected period: **Cash Collected**, **UPI & Digital Payments** (UPI, Card, Bank), and **New Credit Extended (Udhaar)**—clearly labeled separately from revenue.
- **DASH-003:** Display point-in-time balance sheet KPIs: **Total Outstanding Customer Credit (Receivables)**, **Total Outstanding Supplier Payables**, and **Current Inventory Valuation** (at Moving Weighted Average Cost).
- **DASH-004:** Display operational attention feeds: **Low-Stock Products** (on-hand ≤ minimum stock threshold), **Expiring Products** (within configurable warning days, e.g., 7/15/30 days, and already expired stock), **Overdue Udhaar Customers**, and **Overdue Supplier Invoices**.
- **DASH-005:** Display **Recent Transactions** (sales, purchases, expenses, repayments) with status badges and drill-down links.
- **DASH-006:** Render **Daily & Monthly Sales/Gross Profit Trends**, **Profit Margin Trends**, and **Expense Breakdown by Category** charts via Recharts driven strictly by persisted ledger data with configurable date filters (Today, Yesterday, Last 7 Days, This Month, Last Month, Custom Range).

### Module B: Product Management (`PROD`)
- **PROD-001:** Manage product master records: name, optional localized/search aliases, brand, category, subcategory, SKU (unique per store), primary barcode (unique per store when present), product image URL/local upload reference, and `isActive` status.
- **PROD-002:** Support pricing and tax fields: MRP, selling price, default purchase price (reference only; actual costing uses WAC from receipts), tax mode (`INCLUSIVE` / `EXCLUSIVE`), configurable GST rate (`0%`, `5%`, `12%`, `18%`, `28%`, or custom decimal), and optional HSN code.
- **PROD-003:** Support explicit Units of Measure (UoM) and validated multi-unit conversions per product: `baseUnit` (immutable once movements exist), `purchaseUnit` with `purchaseToBaseFactor`, `saleUnit` with `saleToBaseFactor`, and optional alternate sale/pack units (e.g., Carton → 24 pcs, Box → 12 packets, kg → 1000 g, L → 1000 ml) with optional unit-specific barcode and price.
- **PROD-004:** Support `minimumStock` threshold (in base units), `preferredSupplierId`, `trackBatches` flag, and `trackExpiry` flag.
- **PROD-005:** Audit-log every change to selling price, MRP, GST rate, or unit conversion factors.

### Module C: Inventory Management (`INV`)
- **INV-001:** Maintain an **immutable `StockMovement` ledger** recording `productId`, `storeId`, `batchId` (optional), `movementType` (`OPENING_STOCK`, `PURCHASE_IN`, `PURCHASE_RETURN`, `SALE_OUT`, `SALE_RETURN`, `SALE_CANCEL_REVERSAL`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `DAMAGE_WRITE_OFF`, `EXPIRY_WRITE_OFF`, `STOCK_COUNT_GAIN`, `STOCK_COUNT_LOSS`), `quantityDelta` (in base unit), `unitCost`, `totalCost`, `reason`, `referenceType`, `referenceId`, `actorUserId`, and `createdAt`.
- **INV-002:** Maintain transactional `InventoryBalance` per store+product (`onHandQty`, `weightedAvgCost` at 6-decimal precision, `totalAssetValue`) synchronized atomically inside the same DB transaction as `StockMovement`, with a built-in verification check confirming `InventoryBalance.onHandQty == SUM(StockMovement.quantityDelta)`.
- **INV-003:** Support **Opening Stock** entry for store onboarding/new items, updating initial `InventoryBalance` and posting `DR Inventory Asset / CR Owner Capital (Opening Equity)` if valued.
- **INV-004:** Support **Batch & Expiry Tracking** (`InventoryBatch`) for batch-enabled items, deducting stock automatically via **FEFO** (First-Expired-First-Out, falling back to FIFO by `receivedAt`) or explicit batch selection at POS/return.
- **INV-005:** Enforce non-negative stock by default (`allowNegativeStock = false` on Store settings) so POS/outward movements fail gracefully with clear shortage details rather than corrupting WAC.
- **INV-006:** Support **Stock Adjustments** (`DAMAGE_WRITE_OFF`, `EXPIRY_WRITE_OFF`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`) requiring mandatory reason codes and Manager/Owner authorization, posting shrinkage/loss to the ledger.
- **INV-007:** Support **Physical Stock Counting & Reconciliation**: create a `StockCountSession` (full store or category/filtered items), record counted physical quantities, compute variance (`countedQty - systemQty`), and upon Manager/Owner approval post `STOCK_COUNT_GAIN` / `STOCK_COUNT_LOSS` movements + financial shrinkage/gain entries.
- **INV-008:** Provide real-time **Inventory Valuation**, **Low-Stock**, **Expiring/Expired Stock**, **Fast-Moving**, **Slow-Moving**, and **Dead-Stock** (zero sales within configurable N days, e.g., 60/90 days) views and reports.

### Module D: Sales and Point of Sale (`POS`)
- **POS-001:** High-speed POS screen supporting instant product search (by name, alias, SKU, barcode), hardware keyboard-wedge barcode scanning (auto-add/increment on Enter), and quick-pick grid/favorites.
- **POS-002:** Cart management with unit selection (e.g., Packet vs Box or kg vs g), quantity editing, line-level discount (amount or % within role permission limits), and bill-level discount.
- **POS-003:** Server-verified GST calculation respecting product `taxMode` (`INCLUSIVE`/`EXCLUSIVE`) and store `gstRegistrationType` (`REGULAR`/`COMPOSITION`/`UNREGISTERED`), separating `taxableAmount` and `taxAmount` (CGST+SGST split for intra-state display where applicable).
- **POS-004:** Support **Walk-in Customers** without registration for non-credit bills, and registered `Customer` selection (or fast inline customer creation) when *Udhaar* is used or requested.
- **POS-005:** Support **Cash**, **UPI** (with optional UTR/ref), **Card**, **Bank Transfer**, **Credit (Udhaar)**, and **Split Payments** (e.g., ₹200 Cash + ₹150 UPI + ₹100 Udhaar), enforcing `SUM(nonCreditPayments) + creditAmount == grandTotal`.
- **POS-006:** Support **Hold & Resume Bills** (`HELD` status persisted server-side without reserving/deducting stock until finalized, re-validating stock/prices on resume).
- **POS-007:** Generate unique sequential store bill/invoice numbers (e.g., `INV-FY26-000142`), printable receipt view (A4/thermal-ready HTML print CSS), and transaction history search.
- **POS-008:** Support **Bill Cancellation (Void)** via compensating reversal workflow (`status = CANCELLED`, reverse `StockMovement`, reverse `JournalEntry`, reverse `CashbookEntry`/receivable, mandatory reason, Manager/Owner permission) — never hard-deleting completed sales.
- **POS-009:** Support **Sales Returns & Exchanges** (`SalesReturn`) against original completed sales, enforcing `returnedQty <= netReturnableQty`, restoring stock at original `unitCostAtSale`, and settling refund via Cash/UPI/Customer Receivable credit or applying against an Exchange sale.

### Module E: Customer and Udhaar Management (`CUS`)
- **CUS-001:** Maintain `Customer` profiles (full name, optional phone number, address/landmark, optional GSTIN, `creditLimit`, default `paymentTermsDays`, optional Day-1 opening Udhaar balance backed by Owner Opening Equity, notes, `isActive`).
- **CUS-002:** Maintain append-only `CustomerLedgerEntry` per credit sale (`DEBIT`), payment receipt (`CREDIT`), sales return credit (`CREDIT`), or sale void reversal (`CREDIT`), storing running `balanceAfter`.
- **CUS-003:** Enforce configurable `creditLimit` on credit sales (block or require Manager/Owner override when `outstandingBalance + newCredit > creditLimit`).
- **CUS-004:** Record **Partial and Full Repayments** (`CustomerPayment`) with payment method (`CASH`, `UPI`, `BANK_TRANSFER`, `CARD`), optional reference number, and optional invoice allocation; reduce customer receivable and record Cashbook/Bank inflow **without creating a sales transaction**.
- **CUS-005:** Track `dueDate` on credit sales, surface **Overdue Balances** (with ageing buckets: 0–7, 8–30, 31–60, 60+ days), and generate **Customer Statements** (date-filtered ledger + CSV export + copyable WhatsApp-ready plain-text reminder summary in MVP without needing external WhatsApp API).

### Module F: Supplier and Purchase Management (`SUP`)
- **SUP-001:** Maintain `Supplier` profiles (business name, contact person, phone, email, address, optional GSTIN, default credit days, optional Day-1 opening payable balance backed by Owner Opening Equity, notes, `isActive`).
- **SUP-002:** Support **Purchase Orders** (`DRAFT`, `ORDERED`, `PARTIALLY_RECEIVED`, `RECEIVED`, `CANCELLED`) for ordering stock from suppliers without yet changing inventory or payables.
- **SUP-003:** Record **Purchase Invoices / Goods Receipts** (`Purchase`) linked optionally to a Purchase Order: supplier invoice number & date, due date, line items with purchase unit & conversion factor, purchase unit price, GST input tax, batch number & expiry date (when required), discount, and additional landed freight/transport charges allocated cleanly or tracked.
- **SUP-004:** Completing a Purchase Receipt atomically creates `PURCHASE_IN` stock movements, updates `InventoryBalance` (recomputing Moving WAC) and `InventoryBatch`, creates `SupplierLedgerEntry` (`CREDIT` payable for unpaid amount), posts `DR Inventory Asset (+ Input GST) / CR Cash|Bank|Accounts Payable`, and creates `CashbookEntry` if paid immediately (full or partial).
- **SUP-005:** Record **Supplier Payments** (partial or full via Cash/UPI/Bank/Cheque), updating `SupplierLedgerEntry` (`DEBIT` reducing payable), Cashbook/Bank outflow, and `DR Accounts Payable / CR Cash|Bank`.
- **SUP-006:** Record **Purchase Returns** (`PurchaseReturn`) to suppliers for damaged/expired/wrongly supplied goods, deducting stock (`PURCHASE_RETURN`), updating WAC/batch remaining quantity, and reducing Supplier Payable (`DEBIT`) via supplier debit note.

### Module G: Expense Management (`EXP`)
- **EXP-001:** Support store expense categories: Rent, Electricity, Salaries & Wages, Transportation & Freight, Packaging & Carry Bags, Internet & Phone, Maintenance & Repairs, Miscellaneous/Other (plus ability to add custom categories).
- **EXP-002:** Record operating expenses (`Expense`) with category, amount, expense date, payment method (`CASH`, `UPI`, `BANK_TRANSFER`, `CARD`), vendor/payee note, receipt/bill reference or uploaded attachment metadata, and audit history.
- **EXP-003:** Strictly segregate **Owner Withdrawals (`OWNER_DRAWING`)** and **Owner Capital Injections (`OWNER_CAPITAL`)** into a dedicated Owner Equity/Cashbook workflow—never classifying owner drawings as operating expenses.
- **EXP-004:** Support void/reversal of erroneous expense entries (never destructive hard-delete) with audit trail and filterable Expense Reports.

### Module H: Finance, Cashbook, and Accounting Engine (`FIN`)
- **FIN-001:** Maintain a pre-seeded store **Chart of Accounts** (~15 core system accounts across Assets, Liabilities, Equity, Revenue, COGS, Shrinkage, Operating Expenses) and enforce balanced double-entry `JournalEntry` (`SUM(debits) == SUM(credits)`) inside every financial DB transaction.
- **FIN-002:** Enforce all 10 Core Accounting Rules:
  1. Revenue recognized at sale completion, independent of payment collection.
  2. Credit sales create `Accounts Receivable` + `CustomerLedgerEntry`.
  3. Customer repayments reduce `Accounts Receivable`; never double-counted as sales.
  4. Inventory purchases increase `Inventory Asset` (never immediate COGS).
  5. COGS calculated via Perpetual Moving Weighted Average Cost (`Decimal(16,6)` unit cost).
  6. Unsold stock remains on Balance Sheet as `Inventory Asset`.
  7. GST output collected posts to `GST Output Payable` liability (never revenue).
  8. Owner drawings post to `Owner Drawings` equity (never P&L operating expenses).
  9. Sales returns & purchase returns create proper reversal/return postings.
  10. Idempotency keys + unique source constraints `(sourceType, sourceId, entryTag)` prevent duplicate posting.
- **FIN-003:** Maintain a **Daily Cashbook & Cash Register Session** (`CashRegisterSession` + `CashbookEntry`): track opening cash balance, every cash inflow (cash sales, customer cash repayments, owner capital cash-in), every cash outflow (cash expenses, cash supplier payments, cash sales refunds, owner cash drawings), expected closing cash, physical counted closing cash, and explicit `Cash Over/Short` variance.
- **FIN-004:** Track UPI, Card, and Bank clearing balances separately from physical Cash in Drawer (`CashbookEntry` / `PaymentMethodLedger`).
- **FIN-005:** Generate **Management Profit & Loss (P&L) Report** (Gross Sales, Less Sales Returns, Net Revenue, Less COGS, Gross Profit & Margin %, Less Operating Expenses by category, Less Inventory Shrinkage/Damage/Expiry + Cash Over/Short, Net Operating Profit & Margin %) with period-over-period comparisons and **Financial Reconciliation Check** (Trial Balance, Cashbook vs GL Cash, AR Sub-ledger vs GL AR, AP Sub-ledger vs GL AP, Stock Value vs GL Inventory Asset).

### Module I: Reports and Analytics (`REP`)
- **REP-001:** Provide dedicated reports with date-range, category, supplier, customer, staff, and payment-method filters:
  - Sales Report (bill-wise, day-wise, payment-method-wise, cashier-wise, item-wise)
  - Purchase Report (invoice-wise, supplier-wise, item-wise)
  - Profit & Loss Report (monthly/custom range + comparison)
  - Expense Report (category-wise & itemized)
  - Inventory Valuation & Stock Summary Report
  - Stock Movement Ledger Report
  - Stock Ageing, Fast-Moving, Slow-Moving & Dead-Stock Report
  - Stock Adjustment & Wastage Report
  - Expiry & Low-Stock Report
  - Product Profitability Report (Revenue, COGS, Gross Profit, Margin % per SKU)
  - Customer Ledger & Udhaar Ageing Report
  - Supplier Ledger & Payables Ageing Report
  - Daily Cashbook & Payment Method Report
- **REP-002:** Support RFC-4180 compliant **CSV export** (UTF-8 with BOM for clean Excel compatibility with ₹/Devanagari characters) for every report in MVP; reserve PDF and native `.xlsx` exports for Phase 2.

### Module J: Store Management & Daily Operations (`STR`)
- **STR-001:** Manage Store Profile: configurable display name, store legal name, address, phone, GSTIN, `gstRegistrationType` (`UNREGISTERED` / `COMPOSITION` / `REGULAR`), default receipt footer message, timezone (default `Asia/Kolkata`), currency (`INR`), default language (`en`/`hi`/`mr`), and operational flags (`allowNegativeStock`, `lowStockDefaultThreshold`, `expiryAlertDays`).
- **STR-002:** Support **Day Open / Day Close (Daily Closing)** workflow: verify open cash drawer, check for `HELD` bills, review today's Cash/UPI/Credit summary, count physical drawer cash, record `Cash Over/Short` variance if non-zero, and lock the daily cash session with a Daily Closing Summary snapshot.

### Module K: Staff Management & RBAC (`STF`)
- **STF-001:** Manage staff accounts (name, username/phone/email, role, active/disabled status, password reset) with initial Owner setup wizard on first launch (only allowed when zero users exist).
- **STF-002:** Enforce 4 server-side roles (`OWNER`, `MANAGER`, `CASHIER`, `INVENTORY_MANAGER`) via granular permission checks on every API route and Server Action (never UI-only hiding).
- **STF-003:** Track `createdByUserId` on every bill/purchase/expense/movement for cashier-wise and staff activity reporting, plus `LoginHistory` (timestamp, user, IP/user-agent, success/failure).

### Module L: Security and Audit (`SEC`)
- **SEC-001:** Maintain immutable `AuditLog` entries capturing `actorUserId`, `action`, `entityType`, `entityId`, `beforeJson`, `afterJson`, `reason`, `ipAddress`, and `createdAt` for: product price/tax changes, stock adjustments & counts, cancelled sales, sales/purchase returns, customer credit limit changes, supplier/customer balance corrections, expense voids, daily closing variances, and staff/role changes.
- **SEC-002:** Enforce password hashing (`argon2id` or `bcrypt` with strong cost), HTTP-only `SameSite=Lax` signed/database-backed session cookies, CSRF origin protection, and login rate-limiting.
- **SEC-003:** Prohibit permanent deletion of completed financial transactions or stock movements through all application routes and UI; all corrections use reversal/adjustment documents.

### Module M: Localization (`LOC`)
- **LOC-001:** Support complete UI localization across **English (`en`)**, **Hindi (`hi`)**, and **Marathi (`mr`)** using externalized translation dictionaries and user/store language switcher.
- **LOC-002:** Format all monetary amounts in Indian numbering format (`₹1,23,456.75`) and timestamps in the store's configured timezone (`Asia/Kolkata` default).

---

## 6. Non-Functional Requirements (`NFR`)

- **NFR-001 (Performance):** POS barcode scan-to-cart update < 100 ms locally; product search < 200 ms on 10,000 SKUs via PostgreSQL trigram/indexed search; POS checkout transaction commit < 500 ms on local hardware.
- **NFR-002 (Data Integrity & Concurrency):** Simultaneous POS checkouts on two terminals for the same low-stock item must serialize cleanly using PostgreSQL row-level locking (`SELECT ... FOR UPDATE`) or serializable constraints so stock never oversells silently.
- **NFR-003 (Decimal Safety):** All financial and inventory math must use `Decimal` (`decimal.js` / Prisma `Decimal`)—never native JS floating-point arithmetic for monetary totals or WAC.
- **NFR-004 (Idempotency):** Every mutation creating a sale, purchase, payment, return, expense, or stock adjustment must accept and enforce an `Idempotency-Key` so network retries or accidental double-clicks never create duplicate transactions.
- **NFR-005 (Responsiveness & Accessibility):** Usable on desktop counters (`1280px+`), shop tablets (`768px–1024px`), and Android mobile screens (`360px+`), with keyboard shortcuts (`F2` search, `F4` hold, `F9` checkout, `Esc` clear/close) on POS.
- **NFR-006 (Deployment & Backup):** Runs via Docker Compose or local Node.js + PostgreSQL with documented `pg_dump` / `pg_restore` automated daily backup scripts and verification checklists.
- **NFR-007 (Offline Readiness Boundary):** Core runtime requires zero internet connectivity once deployed on shop hardware/LAN. Draft POS carts persist locally across page refreshes; multi-device disconnected offline write-queue sync is explicitly deferred until conflict resolution is implemented and verified.

---

## 7. Scope Boundaries

### 7.1 MVP Scope (Release 1 — Build Phases 0–11)
All requirements in Modules A through L + Localization (`en`, `hi`, `mr`), CSV exports, browser-printable receipts, USB keyboard-wedge barcode scanning, and local-network reliability.

### 7.2 Post-MVP / Future Scope (Build Phase 12+)
- WhatsApp Cloud API / automated *Udhaar* reminder dispatch (MVP provides copyable plain-text/link reminder template only).
- PDF & native `.xlsx` report generation.
- AI / OCR supplier purchase invoice scanning.
- Demand forecasting, smart auto-PO restocking suggestions, and expiry markdown recommendations.
- Native ESC/POS thermal printer daemon, barcode sticker printer integration, and serial/USB weighing scale bridge.
- Multi-device offline POS mutation queue with deterministic conflict resolution.
- Multi-store consolidated dashboard & central catalog management.
- Multi-tenant SaaS billing, GST portal e-invoicing / GSTR-1/3B JSON filing integrations, CCTV/loss-prevention feeds.

### 7.3 Explicit Exclusions (Not Planned for Core MVP)
- Payroll tax/PF/ESI compliance engine (Salaries are recorded simply as Store Operating Expenses).
- E-commerce storefront or consumer delivery fleet tracking.
- Third-party payment gateway integration (UPI/Card payments record the counter receipt amount and optional UTR reference verified on the shopkeeper's UPI soundbox/POS terminal).

---

## 8. Success Metrics

1. **Billing Speed:** Cashier completes a typical 5-item mixed Cash+UPI sale in ≤ 20 seconds using keyboard/scanner.
2. **Ledger Reconciliation:** 100% pass rate on automated integrity assertions: `SUM(StockMovement.quantityDelta) == InventoryBalance.onHandQty`, `SUM(JournalLine.debit) == SUM(JournalLine.credit)`, and zero discrepancy between sub-ledgers (Cashbook, Customer Receivables, Supplier Payables, Inventory Valuation) and General Ledger control accounts.
3. **Zero Silent Data Loss:** Zero hard-deletes on financial/stock records across all endpoints; 100% idempotency protection on transaction retries.
4. **Daily Closing Adoption:** Shop owner reconciles drawer cash and reviews daily profit vs cash collected in ≤ 3 minutes at closing time.

---

## 9. Assumptions & Open Questions

### Assumptions
1. Initial deployment targets a single retail shop (`1 Business -> 1 Store`) running on a shop counter PC/laptop or local mini-server with PostgreSQL 16+.
2. All prices and accounting operate in INR (`₹`).
3. Store accepts UPI via standalone QR/soundbox or third-party swipe machine and records confirmation reference in KiranaOS (no payment gateway SDK required).
4. Most packaged items use GST-inclusive MRP billing, while loose commodities may carry 0% or configured GST rates.

### Open Questions
1. **Local Environment Setup:** Neither `docker` nor `psql` is currently installed on the development workstation (`node v24.20`, `npm 11.19`, `pnpm 12.14` are installed). Should Phase 0 install Docker Engine + Docker Compose or native PostgreSQL 16 on Ubuntu?
2. **Cashier Cost Visibility Default:** Should `CASHIER` role see product `purchasePrice` / `weightedAvgCost` by default, or should cost/margin fields be strictly hidden from cashiers unless explicitly toggled by the `OWNER`? *(Recommended default: Hidden from `CASHIER`.)*
3. **Negative Stock Policy:** Confirm strict blocking of negative stock at POS by default (`allowNegativeStock = false`), with a fast Manager-authorized "Quick Opening/Inward Stock" modal when stock was physically on the shelf but not yet entered. *(Recommended default: Block negative stock.)*
4. **GST Composition vs Regular Default:** Confirm store setup wizard defaults to `UNREGISTERED` / `REGULAR` toggle so small kirana stores below GST registration threshold aren't forced to generate GST tax invoices.
