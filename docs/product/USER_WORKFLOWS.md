# User Workflows: KiranaOS

This document specifies end-to-end operational, inventory, and financial workflows for everyday Indian kirana store operations. Every workflow highlights **actor permissions**, **UI steps**, **validation gates**, **inventory effects**, and **accounting effects**.

---

## 1. Adding a Product with Unit Conversions

**Actors:** Owner, Manager, Inventory Manager  
**Goal:** Add a product (e.g., *Toor Dal* bought in 50 kg bags and sold loose in kg/grams, or *Parle-G* bought in Cartons of 24 packets and sold per packet) with explicit, validated conversions.

```mermaid
flowchart TD
    A["Open Products -> New Product"] --> B["Enter Name, Brand, Category, SKU, Barcode"]
    B --> C["Set Base Stock Unit (e.g., g or pcs)"]
    C --> D["Define Purchase Unit & Factor (e.g., 1 Carton = 24 pcs)"]
    D --> E["Define Sale Unit(s) & Factor (e.g., 1 Packet = 1 pcs)"]
    E --> F["Set MRP, Selling Price, GST %, Tax Mode (Inclusive/Exclusive)"]
    F --> G{"Validations Pass?\nUnique SKU/Barcode,\nFactors > 0, MRP >= Sell?"}
    G -- No --> H["Show Field-Level Errors"]
    H --> B
    G -- Yes --> I["Save Product + ProductUnits + InventoryBalance(0) + AuditLog"]
    I --> J{"Add Opening Stock Now?"}
    J -- Yes --> K["Redirect/Open Opening Stock Modal"]
    J -- No --> L["Product Active at 0 Stock"]
```

**Business Rules:**
- Once `StockMovement` records exist for a product, `baseUnitId` becomes **locked** to preserve historical unit consistency.
- Any subsequent change to selling price, MRP, or GST rate triggers an immutable `AuditLog` entry (`beforeJson` -> `afterJson`).

---

## 2. Receiving Supplier Purchases (Goods Receipt)

**Actors:** Owner, Manager, Inventory Manager  
**Goal:** Record incoming stock from a wholesale distributor, update inventory at Moving Weighted Average Cost (WAC), track batches/expiry, and update supplier payable.

```mermaid
flowchart TD
    A["Open Purchases -> New Purchase"] --> B["Select Supplier (or Link Existing PO)"]
    B --> C["Enter Supplier Invoice No, Date, Due Date"]
    C --> D["Add Line Items: Product, Purchase Unit, Qty, Unit Cost, GST %"]
    D --> E{"Batch/Expiry Tracked?"}
    E -- Yes --> F["Enter Batch No & Expiry Date"]
    E -- No --> G["Skip Batch Fields"]
    F --> H["Enter Immediate Payment (Cash/UPI/Bank) or Leave Unpaid (Credit)"]
    G --> H
    H --> I["Submit with Idempotency-Key"]
    I --> J["DB Transaction:\n1. Convert Qty to Base Units\n2. Create PURCHASE_IN StockMovements\n3. Recompute Moving WAC & InventoryBalance\n4. Create/Update InventoryBatch\n5. Create SupplierLedgerEntry (CREDIT Payable)\n6. If paid now: Cashbook Outflow + SupplierLedger DEBIT\n7. Post Balanced JournalEntry"]
```

**Accounting Rule Verification:**
- Purchase does **NOT** hit COGS or Operating Expenses.
- `DR Inventory Asset` (+ `DR GST Input Tax Credit` if Regular GST store)
- `CR Cash / Bank` (amount paid immediately) + `CR Accounts Payable` (remaining balance).

---

## 3. Standard & Split-Payment POS Sale (Cash / UPI / Card)

**Actors:** Cashier, Manager, Owner  
**Goal:** Complete a fast counter checkout for a walk-in or registered customer in minimal keystrokes.

```mermaid
flowchart TD
    A["Open POS Screen (Cursor in Search/Barcode Input)"] --> B["Scan Barcode or Type Product Name/SKU"]
    B --> C["Auto-add/Increment Item in Cart (Select Sale Unit if multi-unit)"]
    C --> D{"More Items or Hold?"}
    D -- Hold Bill --> E["Save Sale(status=HELD) -> Clear Cart (No Stock/GL Impact)"]
    D -- More Items --> B
    D -- Checkout (F9) --> F["Select Payment Splits (Cash / UPI / Card / Credit)"]
    F --> G{"Includes Credit (Udhaar)?"}
    G -- Yes --> H["Must Select/Quick-Add Customer + Check Credit Limit"]
    G -- No --> I["Walk-in Allowed"]
    H --> J["Submit Sale with Idempotency-Key"]
    I --> J
    J --> K["DB Transaction (Row-Locked InventoryBalance):\n1. Verify Sufficient Stock (unless override)\n2. Allocate FEFO/FIFO Batches if tracked\n3. Record SALE_OUT StockMovements at current WAC\n4. Deduct InventoryBalance\n5. Create Sale, SaleItems (snapshot WAC & GST), SalePayments\n6. Create Cashbook Entries for Cash/UPI/Card\n7. If Credit > 0: Create CustomerLedger DEBIT\n8. Post JournalEntry: Revenue + GST Payable + COGS"]
    K --> L["Display & Print Receipt"]
```

---

## 4. Recording Credit Sales (*Udhaar*) & Customer Repayments

**Actors:** Cashier, Manager, Owner  
**Goal:** Track credit extended at checkout separately from subsequent cash/UPI repayments, guaranteeing zero revenue double-counting.

```mermaid
flowchart LR
    subgraph Day1["Day 1: Credit Sale (₹500)"]
        S1["Sale Completed (₹200 Cash + ₹300 Udhaar)"] --> S2["Revenue = Net Sale (excl. GST)\nCOGS Deducted"]
        S1 --> S3["Cashbook +₹200 Cash"]
        S1 --> S4["CustomerLedger DEBIT +₹300\nGL: DR Accounts Receivable ₹300"]
    end
    subgraph Day7["Day 7: Customer Repayment (₹300 UPI)"]
        R1["Record Customer Payment ₹300 UPI"] --> R2["CustomerLedger CREDIT -₹300\n(Balance to ₹0)"]
        R1 --> R3["Bank/UPI Clearing +₹300"]
        R1 --> R4["GL: DR UPI/Bank ₹300, CR Accounts Receivable ₹300\n(ZERO Sales Revenue Created)"]
    end
```

**Credit Limit Gate:**
- Before committing a sale with `creditAmount > 0`, the backend computes `customer.currentBalance + creditAmount`.
- If `customer.creditLimit > 0` and new balance exceeds limit, the API rejects with `CREDIT_LIMIT_EXCEEDED` unless a `MANAGER` or `OWNER` provides an audited override flag.

---

## 5. Recording Operating Expenses vs. Owner Withdrawals

**Actors:** Manager, Owner (Cashier only if explicitly permitted for petty cash expenses)  
**Goal:** Log daily shop expenses accurately without polluting expenses with personal owner drawings.

```mermaid
flowchart TD
    A{"Transaction Nature?"}
    A -- "Shop Expense (Electricity, Rent, Bags, Wages)" --> B["Expenses -> New Expense"]
    B --> C["Select Category, Amount, Date, Payment Method (Cash/UPI/Bank), Receipt Ref"]
    C --> D["DB Transaction:\n1. Create Expense Record\n2. If Cash: Record Cashbook Outflow\n3. Post GL: DR Expense Account / CR Cash or Bank"]
    A -- "Owner Taking Cash / Putting Capital" --> E["Cashbook -> Owner Equity Entry"]
    E --> F{"Direction?"}
    F -- Withdrawal --> G["Post GL: DR Owner Drawings (3100) / CR Cash or Bank\n(Excluded from P&L Operating Expenses)"]
    F -- Capital Added --> H["Post GL: DR Cash or Bank / CR Owner Capital (3000)"]
```

---

## 6. Handling Sales Returns, Exchanges & Bill Cancellations

**Actors:** Manager, Owner (Cashier may initiate return request if permitted; Void requires Manager/Owner)  
**Goal:** Handle returned items or billing mistakes via auditable compensating documents—never deleting completed bills.

```mermaid
flowchart TD
    A["Locate Original COMPLETED Sale"] --> B{"Full Same-Day Mistake\nor Partial Item Return?"}
    B -- "Full Cancellation (Void)" --> C["Enter Mandatory Void Reason"]
    C --> D["DB Transaction:\n1. Mark Sale status = CANCELLED\n2. Create SALE_CANCEL_REVERSAL StockMovements (at original WAC)\n3. Refund Cash/UPI in Cashbook OR Reverse Customer Udhaar\n4. Post Full Reversal JournalEntry + AuditLog"]
    B -- "Partial Return / Exchange" --> E["Select Returned Items & Qty (<= Sold - Already Returned)"]
    E --> F["Select Refund Mode (Cash / UPI / Reduce Udhaar / Exchange Credit)"]
    F --> G["DB Transaction:\n1. Create SalesReturn & SalesReturnItems\n2. Create SALE_RETURN StockMovements at original unitCostAtSale\n3. Reverse Net Revenue, GST Output, & COGS proportionally\n4. Record Cash Refund or CustomerLedger CREDIT\n5. If Exchange: Link New Sale Settled Against Return Credit"]
```

---

## 7. Recording Damaged / Expired Stock Adjustments

**Actors:** Inventory Manager, Manager, Owner  
**Goal:** Write off spoiled milk, torn packets, or expired snacks so physical shelf matches ledger and loss appears visibly on P&L.

1. Open **Inventory → Stock Adjustments → New Write-Off**.
2. Select Product (and specific `InventoryBatch` if batch/expiry tracked).
3. Choose reason: `DAMAGE_WRITE_OFF` or `EXPIRY_WRITE_OFF` (or general `ADJUSTMENT_OUT`/`ADJUSTMENT_IN` with mandatory explanation).
4. System validates `writeOffQty <= currentBatchRemaining` and `<= currentOnHandQty`.
5. DB Transaction commits:
   - `StockMovement` (`quantityDelta = -qty`, `unitCost = currentWAC`).
   - `InventoryBalance` reduced; `InventoryBatch.remainingQty` reduced.
   - `JournalEntry`: `DR Inventory Shrinkage & Wastage Expense` / `CR Inventory Asset`.
   - `AuditLog` capturing user, batch, quantity, cost impact, and reason.

---

## 8. Performing Physical Stock Count & Reconciliation

**Actors:** Inventory Manager, Manager, Owner  
**Goal:** Reconcile physical shelf counts with system balances safely.

```mermaid
flowchart TD
    A["Create Stock Count Session (Full Store or Category)"] --> B["System Snapshots Expected Qty per Product (for reference)"]
    B --> C["Staff Enter Physical Counted Quantities"]
    C --> D["Review Variance Report (Shortages & Surpluses + ₹ Impact)"]
    D --> E{"Manager/Owner Approves?"}
    E -- "Recount Needed" --> C
    E -- "Approve Reconciliation" --> F["DB Transaction:\nFor each non-zero variance:\n1. Compute delta = countedQty - currentSystemQty\n2. Append STOCK_COUNT_GAIN or STOCK_COUNT_LOSS movement\n3. Adjust InventoryBalance\n4. Post GL Shrinkage/Gain Adjustment\n5. Lock Session as RECONCILED + AuditLog"]
```

*Note:* Variance uses the **delta** against live `currentSystemQty` at approval time (or warns if stock moved during count!) so concurrent POS sales during a count never get overwritten!

---

## 9. Daily Shop Closing (*Dukaan Band* / Cash Reconciliation)

**Actors:** Manager, Owner (Cashier can prepare count; Manager/Owner finalizes close)  
**Goal:** Reconcile physical drawer cash, confirm digital collections, check held bills, and lock the daily cash session.

```mermaid
flowchart TD
    A["Open Store Operations -> Daily Closing"] --> B{"Any HELD Bills Open?"}
    B -- Yes --> C["Prompt Cashier to Resume or Discard Held Bills"]
    B -- No --> D["Display Shift Summary:\nOpening Cash + Cash Sales + Cash Udhaar Received\n- Cash Expenses - Cash Supplier Payments - Cash Refunds - Owner Cash Drawings\n= Expected Closing Cash"]
    C --> D
    D --> E["Count Physical Notes & Coins -> Enter Counted Closing Cash"]
    E --> F["System Calculates Variance = Counted - Expected"]
    F --> G{"Variance != 0?"}
    G -- Yes --> H["Require Variance Note; Post Cash Over/Short GL Entry + AuditLog"]
    G -- No --> I["Confirm Exact Match"]
    H --> J["Close CashRegisterSession -> Carry Forward Counted Cash as Next Day's Expected Opening Cash"]
    I --> J
```

---

## 10. Reviewing Monthly Profit & Loss (P&L)

**Actors:** Owner, Manager (if granted `finance:view_pnl`)  
**Goal:** Understand true business profitability separately from cash flow and balance sheet changes.

1. Navigate to **Reports → Profit & Loss** (or Dashboard period filter).
2. Select period (e.g., *This Month: 1 Dec – 31 Dec* vs *Previous Month*).
3. System queries posted `JournalLines` and verified sub-ledgers for the date range:
   - **Gross Sales** − **Sales Returns** = **Net Sales Revenue** *(excludes GST)*
   - **Less: Cost of Goods Sold (COGS)** *(Moving WAC of sold goods minus returned goods)*
   - **= Gross Profit** & **Gross Margin %**
   - **Less: Operating Expenses** *(Rent, Electricity, Salaries, Transport, Packaging, Maintenance, etc. — excludes Owner Drawings)*
   - **Less: Inventory Shrinkage / Wastage & Cash Over/Short**
   - **= Net Operating Profit** & **Net Margin %**
4. Below the P&L summary, a clearly separated **Cash & Balance Summary** box shows:
   - Cash & UPI Collected in period, Supplier Payments made, Owner Drawings taken, Closing Inventory Value, Customer Receivables, and Supplier Payables — educating the owner on why Profit ≠ Bank/Cash Balance.
5. Export clean UTF-8 CSV if needed for their CA/accountant.
