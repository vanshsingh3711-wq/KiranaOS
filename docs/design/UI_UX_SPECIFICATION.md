# UI/UX Specification: KiranaOS

**Design Philosophy:** Fast counter ergonomics, zero accounting jargon in day-to-day workflows, explicit visual separation of Cash vs. Profit vs. Credit, clean modern fintech-style readability, and zero unnecessary decorative clutter.

---

## 0. Visual Design & 60:30:10 Color System

KiranaOS enforces a strict **60:30:10 fintech color ratio** across all desktop, tablet, and mobile screens:

| Proportion | Role | Token / Hex | Usage |
| :---: | :--- | :--- | :--- |
| **60%** | **Cool White** (Canvas & Content) | `#F4F7FA` *(cards `#FFFFFF` / `#F4F7FA`, border `#DCE4EE`)* | Page canvas, main workspace backgrounds, table/card content areas, modal bodies. |
| **30%** | **Midnight Blue** (Structure & Text) | `#172B4D` *(muted text `#4A5D7A`)* | Left sidebar background, navigation rails, section headers, headings, primary body ink, table headers. |
| **10%** | **Electric Teal** (Action & Highlight) | `#16B8A6` *(accessible hover/text `#129E8E` / `#0E7C70`)* | Primary CTAs (`Collect & Print`, `Save`, `Receive Payment`), active sidebar item indicator, focus rings, KPI accent highlights. |

**Contrast & Accessibility Rule:** Primary `#16B8A6` buttons use Midnight Blue (`#172B4D`) foreground text (WCAG AA compliant) for sharp legibility; semantic status colors (`#DC2626` danger/overdue, `#D97706` low-stock/warning, `#0F766E` success) are reserved strictly for status indicators paired with text labels.

---

## 1. Navigation & Page Hierarchy

### 1.1 Application Shell
- **Desktop / Tablet (`>= 1024px`):** Compact collapsible left sidebar (`240px` expanded / `68px` icon rail) + slim top bar (`52px`) showing Store Name, Open/Closed Register Status Pill, Language Switcher (`EN | हिं | मर`), Quick Search / Jump to POS (`Alt+P`), and Current User Menu.
- **Mobile (`< 768px`):** Sticky top header + bottom navigation bar with 4 primary destinations (**POS**, **Dashboard**, **Udhaar**, **More Menu** drawer) so shopkeepers can check balances or log expenses one-handed.

### 1.2 Sidebar Navigation (Role-Filtered Visibility + Backend Guarded)
1. **Dashboard** (`/`) — KPIs, Alerts, Charts, Recent Activity *(Owner, Manager; restricted summary for others)*.
2. **POS Billing** (`/pos`) — Full-height counter checkout workspace *(Cashier, Manager, Owner)*.
3. **Sales & Returns** (`/sales`) — Bill history, held bills, receipts, voids, returns.
4. **Customers & Udhaar** (`/customers`) — Customer list, overdue badges, payment collection, statements.
5. **Products** (`/products`) — Catalog, categories, unit conversions, pricing.
6. **Inventory** (`/inventory`) — Stock balances, movement ledger, batches/expiry, adjustments, physical stock counts.
7. **Purchases & Suppliers** (`/purchases`, `/suppliers`) — Purchase orders, supplier bills, returns, payables ledger.
8. **Expenses & Cashbook** (`/expenses`, `/cashbook`) — Expenses, owner drawings/capital, daily cash register open/close.
9. **Reports** (`/reports`) — P&L, sales/purchase/inventory/ageing reports + CSV export.
10. **Staff & Audit** (`/staff`, `/audit`) — Staff accounts, permissions, login history, audit log.
11. **Settings** (`/settings`) — Store profile, GST mode, receipt footer, localization defaults, backup status.

---

## 2. Key Screen Specifications

### 2.1 Business Dashboard (`/`)
Designed around immediate clarity—never confusing Revenue, Cash Collected, Gross Profit, and Net Profit:
- **Top Control Strip:** Date range presets (`Today`, `Yesterday`, `7 Days`, `This Month`, `Last Month`, `Custom`) + Cash Register status pill (`Register Open: ₹4,250` or `Day Closed`).
- **Row 1 — Profitability Cards (Accrual Basis):**
  - **Net Sales** *(excl. GST)* with return deduction subtitle.
  - **Gross Profit** (`Net Sales − COGS`) + Gross Margin %.
  - **Operating Expenses** *(excl. Owner Drawings)*.
  - **Estimated Net Operating Profit** (`Gross Profit − Expenses − Shrinkage`) with subtle info tooltip explaining formula.
- **Row 2 — Cash & Balance Sheet Cards:**
  - **Cash Collected** vs **UPI / Digital Collected** *(separated cleanly from Revenue)*.
  - **Customer Udhaar (Receivables)** with overdue count badge.
  - **Supplier Dues (Payables)** with overdue count badge.
  - **Inventory Valuation** *(at Moving WAC)*.
- **Row 3 — Action Alerts (2-Column):**
  - **Needs Attention:** Low-Stock items (`Buy / Create PO` shortcut) & Expiring/Expired batches (`Write Off / Review` shortcut).
  - **Recent Transactions:** Last 10 sales/purchases/repayments/expenses with click-through to detail.
- **Row 4 — Trends (Recharts):**
  - Daily/Monthly Sales vs Gross Profit Bar/Area Chart.
  - Expense Breakdown Donut/Horizontal Bar Chart.

### 2.2 POS Counter Screen (`/pos`)
Optimized for < 20-second checkouts and full keyboard flow:
- **Layout (Desktop Split 60/40):**
  - **Left Pane (Catalog & Scan):**
    - Always-focused **Search / Barcode Input** (`F2` shortcut). USB barcode scanner input automatically matches exact barcode/unitBarcode and increments cart qty by 1 with subtle beep/flash feedback; typing text shows instant dropdown of matching products showing Name, Brand, Stock on hand, and Selling Price.
    - **Quick-Pick Grid** below search: pinned fast-moving staples (loose Dal, Rice, Sugar, Milk, Bread, Eggs) with 1-tap add.
  - **Right Pane (Active Cart & Payment):**
    - Customer selector pill (`Walk-in Customer` default, or quick search/inline `+ New Customer` for Udhaar).
    - Cart rows: Item Name, **Unit Dropdown** (e.g., `1 kg` / `500 g` / `Packet` / `Box`), **Qty Stepper (`-` / input / `+`)**, Rate, Line Discount, Line Total, Remove (`Del`).
    - Summary Footer: Subtotal, Discount (`Bill % or ₹`), GST Breakdown (`CGST + SGST` or `Tax Included` note), **Grand Total** in large high-contrast INR typography.
    - Action Bar: **Hold Bill (`F4`)**, **Clear**, **Held Bills Badge (`2`)**, and primary **Collect & Print (`F9`)**.
- **Checkout Modal / Drawer (Fast Split Payment):**
  - Quick buttons: `Exact Cash`, `Exact UPI`, `Split`, `Full Udhaar`.
  - Split inputs: Cash Received (auto-shows **Change to Return**), UPI Amount + optional UTR, Card Amount, Credit (Udhaar) Amount + live Customer Balance & Credit Limit meter!
  - On submit: disables button with spinner + `Idempotency-Key`, opens **Print Receipt Preview** (`Ctrl+P` ready, 80mm thermal & A4 clean CSS) + `New Bill (Enter)` focus.

### 2.3 Product Form (`/products/new` & `/products/[id]`)
Clean 3-section form avoiding overwhelming multi-tab complexity:
1. **Basic Info & Tax:** Product Name, Search Aliases *(e.g. "Chawal, Tandul")*, Brand, Category/Subcategory, SKU, Barcode, HSN, Tax Mode (`MRP Inclusive` default / `Exclusive`), GST Rate (`0, 5, 12, 18, 28`), Preferred Supplier.
2. **Units & Conversions (Live Preview):**
   - Base Stock Unit (e.g. `g` or `pcs` — shows lock badge once movements exist).
   - Purchase Unit & Conversion (e.g. `1 Carton = [24] pcs` — live sentence: *"Buying 1 Carton adds 24 pcs to stock"*).
   - Default Sale Unit & Conversion + optional extra sale packs (`500 g`, `Box`).
3. **Pricing & Stock Alerts:** Purchase Reference Price, MRP, Selling Price, Min Stock Alert, Checkboxes for `Track Batches` & `Track Expiry`.

### 2.4 Inventory Views (`/inventory`)
Sub-tabs: **Stock Balances**, **Movement Ledger**, **Batches & Expiry**, **Adjustments / Write-Offs**, **Stock Counts**.
- Every row clearly separates **Physical Qty** (in base & default sale unit, e.g., `48 pcs (2 Cartons)`) from **Stock Value (₹)** (hidden for roles without `product:view_cost`).
- Stock Movement Ledger shows color-coded `+` / `-` deltas, movement type badge, reference document link (`INV-...`, `PUR-...`), user, and timestamp in `Asia/Kolkata`.

### 2.5 Purchase Entry (`/purchases/new`)
- Header: Supplier selector, Invoice No, Invoice Date, Due Date, optional linked PO.
- Line grid: Product search, Purchase Unit, Qty, Unit Rate, Discount, GST %, Batch No & Expiry Date (auto-highlighted if product tracks expiry), Freight/Transport charges.
- Bottom summary: Net Payable, Immediate Payment (Cash/UPI/Bank) + Balance on Credit -> clear preview: *"Adds ₹X to Inventory, ₹Y to Supplier Payable"*.

### 2.6 Customer & Supplier Ledgers (`/customers/[id]`, `/suppliers/[id]`)
- **Top Summary Banner:** Name, Phone, Credit Limit bar (for customers), Current Balance (`₹2,450 To Collect` or `₹18,200 To Pay`), Overdue Alert badge, Primary Action Button (`Receive Payment` / `Pay Supplier`), and `Copy Reminder` (for customers) / `Export CSV`.
- **Ledger Table:** Chronological passbook style (`Date | Ref | Particulars | Debit (+) | Credit (-) | Running Balance`), with clear badges distinguishing `Credit Sale` vs `Repayment` vs `Return`.

### 2.7 Expenses & Daily Closing (`/expenses`, `/cashbook`)
- Quick Expense modal/drawer (`Category`, `Amount`, `Method`, `Date`, `Receipt Ref`, `Notes`) plus distinct secondary tab for **Owner Capital / Drawings** with explicit helper banner: *"Personal owner withdrawals are tracked here and will NOT reduce your shop's business profit."*
- **Daily Closing Screen:** Guided 3-step checklist: (1) Held bills check, (2) Expected Drawer Cash calculation card (`Opening + Cash In − Cash Out`), (3) Physical Note/Coin counter helper + Actual Cash input -> displays exact match or `Cash Short/Over ₹X` before locking day.

---

## 3. Shared States & Usability Rules

### 3.1 Loading, Empty, and Error States
- **Loading:** Skeleton rows/cards matching exact content geometry (never blocking full-page blank white screens for partial widgets).
- **Empty States:** Clear plain-language explanation + single primary CTA (e.g., *"No products added yet — Add your first item or import starter units"*).
- **Error States:** Actionable error banners preserving entered form state; validation errors highlighted directly below offending fields; financial guard errors (e.g., *"Only 4 packets in stock, requested 6"*) display exact numbers.

### 3.2 Responsive Design Rules
- Tables transform into scannable **stacked summary cards** on mobile (`< 768px`) rather than forcing horizontal scroll on every workflow, except dense ledger/report tables which use sticky first column + clean horizontal scroll container.
- Touch targets at least `40px × 40px` on tablet/mobile POS buttons.

### 3.3 Accessibility & Keyboard Navigation
- Semantic HTML landmarks, ARIA labels on icon buttons, high-contrast color tokens (WCAG AA `>= 4.5:1`), visible focus rings (`focus-visible:ring-2`), and full keyboard operability across POS (`F2`, `F4`, `F9`, `Tab`, `Enter`, `Esc`).
- Status never conveyed by color alone (always paired with icon + text label: e.g., `Low Stock`, `Expired`, `Overdue`).
