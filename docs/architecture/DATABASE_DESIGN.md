# Database Design: KiranaOS

**DBMS:** PostgreSQL 16+  
**ORM:** Prisma (`prisma/schema.prisma` + versioned SQL migrations)  
**Key Principles:**
1. **Multi-store Ownership Ready:** Every business entity scopes to `storeId` (under `Business`).
2. **Decimal Safety:** Money uses `DECIMAL(14,2)`, unit cost / WAC uses `DECIMAL(16,6)`, quantities use `DECIMAL(14,3)`, conversion factors use `DECIMAL(14,6)`.
3. **No Hard Deletes on Financial/Stock Records:** All financial/stock foreign keys use `ON DELETE RESTRICT`; corrections use reversal/return records.
4. **Immutable Ledgers + Verifiable Projections:** `StockMovement`, `JournalEntry`/`JournalLine`, `CustomerLedgerEntry`, `SupplierLedgerEntry`, `CashbookEntry`, and `AuditLog` are append-only. Cached projections (`InventoryBalance`, `Customer.currentBalance`, `Supplier.currentBalance`) update atomically inside the same DB transaction and remain 100% reconcilable from ledger sums.

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    Business ||--o{ Store : owns
    Store ||--o{ User : employs
    Store ||--o{ Category : organizes
    Store ||--o{ Product : stocks
    Store ||--o{ Supplier : buys_from
    Store ||--o{ Customer : sells_to
    Store ||--o{ Account : maintains_coa

    User ||--o{ Session : holds
    User ||--o{ AuditLog : triggers

    Category ||--o{ Product : classifies
    UnitOfMeasure ||--o{ Product : base_unit
    Product ||--o{ ProductUnit : converts
    Product ||--|| InventoryBalance : tracks_balance
    Product ||--o{ InventoryBatch : tracks_batches
    Product ||--o{ StockMovement : records_ledger

    Supplier ||--o{ PurchaseOrder : receives_po
    Supplier ||--o{ Purchase : bills
    Supplier ||--o{ SupplierPayment : paid_via
    Supplier ||--o{ SupplierLedgerEntry : ledger

    PurchaseOrder ||--o{ PurchaseOrderItem : lines
    Purchase ||--o{ PurchaseItem : lines
    Purchase ||--o{ PurchaseReturn : returned_via
    PurchaseReturn ||--o{ PurchaseReturnItem : lines

    Customer ||--o{ Sale : buys
    Customer ||--o{ CustomerPayment : repays
    Customer ||--o{ CustomerLedgerEntry : ledger

    Sale ||--o{ SaleItem : lines
    Sale ||--o{ SalePayment : paid_by
    Sale ||--o{ SalesReturn : returned_via
    SalesReturn ||--o{ SalesReturnItem : lines

    ExpenseCategory ||--o{ Expense : categorizes
    Store ||--o{ Expense : incurs
    Store ||--o{ CashRegisterSession : opens_closes
    CashRegisterSession ||--o{ CashbookEntry : logs_cash_and_digital

    Store ||--o{ JournalEntry : posts_gl
    JournalEntry ||--o{ JournalLine : balanced_lines
    Account ||--o{ JournalLine : aggregates

    Store ||--o{ StockCountSession : counts
    StockCountSession ||--o{ StockCountItem : count_lines
```

---

## 2. Core Entities & Schema Specification

### 2.1 Tenancy, Store, Auth & Operations

#### `Business`
- `id` (UUID PK), `name`, `legalName`, `createdAt`, `updatedAt`.

#### `Store`
- `id` (UUID PK), `businessId` (FK -> Business)
- `name` (configurable store name), `code` (unique short code), `address`, `phone`, `email`
- `gstin` (nullable), `gstRegistrationType` (`UNREGISTERED | COMPOSITION | REGULAR`, default `UNREGISTERED`)
- `currency` (default `'INR'`), `timezone` (default `'Asia/Kolkata'`), `defaultLocale` (`'en' | 'hi' | 'mr'`, default `'en'`)
- `receiptHeader`, `receiptFooter`
- `allowNegativeStock` (Boolean, default `false`)
- `expiryAlertDays` (Int, default `30`), `defaultMinStock` (Decimal(14,3), default `5`)
- `isActive`, `createdAt`, `updatedAt`.

#### `User`
- `id` (UUID PK), `storeId` (FK -> Store)
- `fullName`, `username` (unique per store), `phone` (nullable), `email` (nullable)
- `passwordHash` (Argon2id string)
- `role` (`OWNER | MANAGER | CASHIER | INVENTORY_MANAGER`)
- `preferredLocale` (`'en' | 'hi' | 'mr'`, default `'en'`)
- `maxDiscountPct` (Decimal(5,2), default `0` for cashier limits)
- `isActive` (Boolean), `lastLoginAt`, `createdAt`, `updatedAt`.
- **Indexes:** `UNIQUE(storeId, username)`, `INDEX(storeId, role, isActive)`.

#### `Session` & `LoginHistory`
- `Session`: `id` (UUID PK), `userId` (FK), `storeId` (FK), `tokenHash` (unique CHAR(64)), `expiresAt`, `ipAddress`, `userAgent`, `revokedAt`, `createdAt`.
- `LoginHistory`: `id` (UUID PK), `storeId`, `userId` (nullable if unknown username), `usernameAttempted`, `success` (Boolean), `ipAddress`, `userAgent`, `failureReason`, `createdAt`.

#### `SequenceCounter`
- `id` (UUID PK), `storeId` (FK), `docType` (`SALE_INV | PURCHASE | SALE_RET | PUR_RET | PO | EXPENSE | PAYMENT_IN | PAYMENT_OUT`), `fiscalYear` (e.g. `'2026-27'`), `prefix` (e.g. `'INV'`), `lastNumber` (Int).
- **Constraints:** `UNIQUE(storeId, docType, fiscalYear)`.

#### `IdempotencyRecord`
- `id` (UUID PK), `storeId` (FK), `key` (VARCHAR(128)), `endpoint` (VARCHAR(128)), `requestHash` (CHAR(64)), `statusCode` (Int), `responseJson` (JSONB), `createdAt`, `expiresAt`.
- **Constraints:** `UNIQUE(storeId, key, endpoint)`.

---

### 2.2 Product Catalog & Units

#### `Category`
- `id` (UUID PK), `storeId` (FK), `parentId` (nullable self-FK for subcategories), `name`, `slug`, `isActive`, `createdAt`, `updatedAt`.
- **Constraints:** `UNIQUE(storeId, parentId, name)` (plus partial unique index when `parentId IS NULL`).

#### `UnitOfMeasure`
- `id` (UUID PK), `storeId` (nullable for global system presets or store-scoped), `code` (`pcs`, `pkt`, `box`, `ctn`, `kg`, `g`, `L`, `ml`, `dz`), `name`, `symbol`, `isDiscrete` (Boolean: e.g. `pcs`=true, `kg`=false).
- **Constraints:** `UNIQUE(storeId, code)`.

#### `Product`
- `id` (UUID PK), `storeId` (FK), `categoryId` (FK -> Category), `preferredSupplierId` (nullable FK -> Supplier)
- `name`, `brand` (nullable), `searchAliases` (nullable text for Hindi/Marathi transliterations like `chawal, tandul, atta`)
- `sku` (VARCHAR(64)), `barcode` (nullable VARCHAR(64)), `hsnCode` (nullable VARCHAR(16))
- `baseUnitId` (FK -> UnitOfMeasure — **immutable once `StockMovement` exists**)
- `mrp` (Decimal(14,2)), `sellingPrice` (Decimal(14,2) per base unit or default sale unit — *Design choice: store `sellingPrice` per **default sale unit** or per **base unit**? Store prices explicitly per `baseUnit` AND per `ProductUnit` override so 1 kg price vs 500 g packet price has zero rounding mismatch! Wait: `mrp` & `sellingPrice` on `Product` represent the **base unit** price OR `defaultSaleUnit` price? Let's make it crystal clear: `ProductUnit` has `sellingPrice` and `mrp` for each configured unit, while `Product.sellingPrice` & `Product.mrp` store the **default sale unit** display values and `baseUnitSellingPrice` or computed rate is always unambiguous! Even cleaner and zero ambiguity: store `Product.mrp` and `Product.sellingPrice` strictly in terms of **1 Base Unit**, AND each `ProductUnit` holds `factorToBase`, `unitMrp` (optional/computed), `unitSellingPrice` (optional/computed) so whether a product's base unit is `pcs` (factor 1) or `g` (`kg` sale unit factor 1000), prices are always exact!* Let's explicitly store `baseUnitSellingPrice` / `sellingPricePerBaseUnit` OR store `ProductUnit` prices explicitly and document it unambiguously!).
  - *Refinement check:* Suppose Sugar base unit = `g`, default sale unit = `kg` (factor 1000). A shopkeeper types "Selling Price = ₹44 per kg", NOT "₹0.044 per g"! So storing prices on `ProductUnit` (or `defaultSaleUnit` price + `Decimal(16,6)` base unit equivalent) is WAY more intuitive and accurate! Let's specify:
    - `Product`: `baseUnitId`, `defaultPurchaseUnitId`, `defaultSaleUnitId`, `purchasePrice` (reference per purchase unit, Decimal(14,2)), `mrp` (per default sale unit, Decimal(14,2)), `sellingPrice` (per default sale unit, Decimal(14,2)), `taxMode` (`INCLUSIVE | EXCLUSIVE`, default `INCLUSIVE`), `gstRate` (Decimal(5,2), default `0.00`)
    - `ProductUnit`: `id`, `productId` (FK), `unitId` (FK -> UnitOfMeasure), `factorToBase` (Decimal(14,6) > 0), `isBase` (Boolean), `isDefaultPurchase` (Boolean), `isDefaultSale` (Boolean), `unitBarcode` (nullable), `unitMrp` (nullable Decimal(14,2)), `unitSellingPrice` (nullable Decimal(14,2)).
    - When `isBase = true`, `factorToBase = 1.000000`. All quantities in `StockMovement`, `InventoryBalance`, and `InventoryBatch` are strictly in `baseUnit`.
- `minStockLevel` (Decimal(14,3) in base unit), `trackBatches` (Boolean), `trackExpiry` (Boolean), `imageUrl` (nullable), `isActive` (Boolean), `createdAt`, `updatedAt`.
- **Constraints & Indexes:** `UNIQUE(storeId, sku)`, `UNIQUE(storeId, barcode)` (nullable unique), `INDEX(storeId, isActive, name)`, `GIN/Trigram index` on `(name, brand, searchAliases)`.

---

### 2.3 Inventory Engine (Immutable Ledger + Projections)

#### `InventoryBalance`
- `id` (UUID PK), `storeId` (FK), `productId` (FK -> Product)
- `onHandQty` (Decimal(14,3), default `0.000`) — *in `baseUnit`*
- `weightedAvgCost` (Decimal(16,6), default `0.000000`) — *cost per 1 `baseUnit`*
- `inventoryAssetValue` (Decimal(14,2), default `0.00`)
- `lastMovementAt` (nullable timestamp), `version` (Int, default `0`), `updatedAt`.
- **Constraints:** `UNIQUE(storeId, productId)`. Check constraint `onHandQty >= 0` enforced whenever store `allowNegativeStock = false` via application lock + optional DB trigger/check.

#### `InventoryBatch`
- `id` (UUID PK), `storeId` (FK), `productId` (FK -> Product)
- `batchNumber` (VARCHAR(64)), `expiryDate` (DATE nullable), `receivedAt` (TIMESTAMPTZ)
- `purchaseItemId` (nullable FK -> PurchaseItem)
- `receivedQty` (Decimal(14,3)), `remainingQty` (Decimal(14,3)), `unitCost` (Decimal(16,6))
- `createdAt`, `updatedAt`.
- **Indexes:** `INDEX(storeId, productId, remainingQty, expiryDate, receivedAt)` (optimizes FEFO/FIFO lookup).

#### `StockMovement` *(Append-Only Immutable Ledger)*
- `id` (UUID PK), `storeId` (FK), `productId` (FK -> Product), `batchId` (nullable FK -> InventoryBatch)
- `movementType` (`OPENING_STOCK | PURCHASE_IN | PURCHASE_RETURN | SALE_OUT | SALE_RETURN | SALE_CANCEL_REVERSAL | ADJUSTMENT_IN | ADJUSTMENT_OUT | DAMAGE_WRITE_OFF | EXPIRY_WRITE_OFF | STOCK_COUNT_GAIN | STOCK_COUNT_LOSS`)
- `quantityDelta` (Decimal(14,3) — positive for inward, negative for outward, in `baseUnit`)
- `balanceAfter` (Decimal(14,3) — snapshot after this movement)
- `unitCost` (Decimal(16,6) — cost per `baseUnit` used for valuation/COGS)
- `totalCost` (Decimal(14,2) — signed asset value delta)
- `displayUnitId` (nullable FK -> UnitOfMeasure), `displayQty` (nullable Decimal(14,3)), `conversionFactor` (nullable Decimal(14,6))
- `referenceType` (`OPENING | PURCHASE | PURCHASE_RETURN | SALE | SALE_RETURN | ADJUSTMENT | STOCK_COUNT`)
- `referenceId` (UUID), `reason` (nullable text), `actorUserId` (FK -> User), `createdAt` (TIMESTAMPTZ).
- **Indexes:** `INDEX(storeId, productId, createdAt DESC)`, `INDEX(storeId, referenceType, referenceId)`, `INDEX(storeId, movementType, createdAt)`.

#### `StockCountSession` & `StockCountItem`
- `StockCountSession`: `id`, `storeId`, `countNumber`, `scopeType` (`FULL | CATEGORY | CUSTOM`), `categoryId` (nullable), `status` (`DRAFT | IN_PROGRESS | RECONCILED | CANCELLED`), `createdByUserId`, `approvedByUserId` (nullable), `reconciledAt`, `notes`, `createdAt`.
- `StockCountItem`: `id`, `sessionId` (FK), `productId` (FK), `systemQtySnapshot` (Decimal(14,3)), `countedQty` (nullable Decimal(14,3)), `varianceQty` (nullable Decimal(14,3)), `unitCostAtReconcile` (nullable Decimal(16,6)), `notes`.
- **Constraints:** `UNIQUE(sessionId, productId)`.

---

### 2.4 Suppliers & Purchases

#### `Supplier`
- `id` (UUID PK), `storeId` (FK), `name`, `contactPerson` (nullable), `phone` (nullable), `email` (nullable), `address` (nullable), `gstin` (nullable), `defaultPaymentTermsDays` (Int, default `0`), `currentPayableBalance` (Decimal(14,2), default `0.00`), `notes`, `isActive`, `createdAt`, `updatedAt`.
- **Indexes:** `INDEX(storeId, isActive, name)`.

#### `PurchaseOrder` & `PurchaseOrderItem`
- `PurchaseOrder`: `id`, `storeId`, `poNumber`, `supplierId` (FK), `status` (`DRAFT | ORDERED | PARTIALLY_RECEIVED | RECEIVED | CANCELLED`), `expectedDate`, `notes`, `createdByUserId`, `createdAt`, `updatedAt`.
- `PurchaseOrderItem`: `id`, `purchaseOrderId` (FK), `productId` (FK), `unitId` (FK), `orderedQty` (Decimal(14,3)), `receivedQty` (Decimal(14,3)), `expectedUnitPrice` (Decimal(14,2)).

#### `Purchase` & `PurchaseItem`
- `Purchase`: `id`, `storeId`, `purchaseNumber` (internal sequential), `supplierId` (FK), `purchaseOrderId` (nullable FK), `supplierInvoiceNo` (nullable), `invoiceDate`, `dueDate` (nullable), `subtotalAmount` (Decimal(14,2)), `discountAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `freightCharges` (Decimal(14,2)), `grandTotal` (Decimal(14,2)), `paidAmount` (Decimal(14,2)), `balanceDue` (Decimal(14,2)), `status` (`COMPLETED | PARTIALLY_RETURNED | RETURNED | VOIDED`), `notes`, `createdByUserId`, `createdAt`.
  - **Constraint:** `UNIQUE(storeId, purchaseNumber)`.
- `PurchaseItem`: `id`, `purchaseId` (FK), `productId` (FK), `unitId` (FK), `unitQty` (Decimal(14,3)), `conversionFactor` (Decimal(14,6)), `baseQty` (Decimal(14,3)), `returnedBaseQty` (Decimal(14,3), default `0`), `unitPrice` (Decimal(14,2) per purchase unit), `discountAmount` (Decimal(14,2)), `gstRate` (Decimal(5,2)), `taxableAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `lineTotal` (Decimal(14,2)), `effectiveBaseUnitCost` (Decimal(16,6) — calculated from net line cost + proportionally allocated `freightCharges`, plus `taxAmount` if `Store.gstRegistrationType` is `UNREGISTERED` or `COMPOSITION`), `batchNumber` (nullable), `expiryDate` (nullable DATE).

#### `PurchaseReturn` & `PurchaseReturnItem`
- `PurchaseReturn`: `id`, `storeId`, `returnNumber`, `purchaseId` (FK), `supplierId` (FK), `returnDate`, `totalTaxable` (Decimal(14,2)), `totalTax` (Decimal(14,2)), `totalAmount` (Decimal(14,2)), `settlementMode` (`REDUCE_PAYABLE | CASH_REFUND | BANK_REFUND`), `reason`, `createdByUserId`, `createdAt`.
- `PurchaseReturnItem`: `id`, `purchaseReturnId` (FK), `purchaseItemId` (FK), `productId` (FK), `batchId` (nullable FK), `baseQty` (Decimal(14,3)), `unitCost` (Decimal(16,6)), `taxAmount` (Decimal(14,2)), `lineTotal` (Decimal(14,2)).

#### `SupplierPayment` & `SupplierLedgerEntry`
- `SupplierPayment`: `id`, `storeId`, `paymentNumber`, `supplierId` (FK), `purchaseId` (nullable FK), `amount` (Decimal(14,2)), `paymentMethod` (`CASH | UPI | BANK_TRANSFER | CARD | CHEQUE`), `referenceNumber` (nullable), `paymentDate`, `notes`, `status` (`POSTED | REVERSED`), `createdByUserId`, `createdAt`.
- `SupplierLedgerEntry` *(Append-Only)*: `id`, `storeId`, `supplierId` (FK), `entryType` (`OPENING_BALANCE_CREDIT | PURCHASE_CREDIT | PAYMENT_DEBIT | RETURN_DEBIT | REVERSAL`), `referenceType`, `referenceId`, `debitAmount` (Decimal(14,2)), `creditAmount` (Decimal(14,2)), `balanceAfter` (Decimal(14,2)), `entryDate`, `notes`, `createdAt`.
  - **Index:** `INDEX(storeId, supplierId, entryDate DESC, createdAt DESC)`.

---

### 2.5 Customers, Udhaar & Sales / POS

#### `Customer`
- `id` (UUID PK), `storeId` (FK), `name`, `phone` (nullable), `address` (nullable), `gstin` (nullable), `creditLimit` (Decimal(14,2), default `0.00` — `0` means no credit allowed unless explicitly set or policy defined; wait—let's add `hasCreditLimit: Boolean` or `creditLimit: Decimal(14,2) nullable` where `null` = unlimited/store default and `0.00` = cash-only! Yes—`creditLimit` nullable makes zero vs unlimited unambiguous!), `paymentTermsDays` (Int, default `15`), `currentBalance` (Decimal(14,2), default `0.00`), `notes`, `isActive`, `createdAt`, `updatedAt`.
- **Indexes:** `UNIQUE(storeId, phone)` (partial when phone IS NOT NULL), `INDEX(storeId, isActive, name)`.

#### `Sale` & `SaleItem` & `SalePayment`
- `Sale`: `id` (UUID PK), `storeId` (FK), `invoiceNumber` (nullable until `COMPLETED`), `customerId` (nullable FK -> Customer), `status` (`HELD | COMPLETED | CANCELLED | PARTIALLY_RETURNED | RETURNED`), `saleDate` (TIMESTAMPTZ)
- `subtotalGross` (Decimal(14,2)), `discountAmount` (Decimal(14,2)), `taxableAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `roundOffAmount` (Decimal(6,2), default `0.00`), `grandTotal` (Decimal(14,2))
- `paidAmount` (Decimal(14,2)), `creditAmount` (Decimal(14,2)), `totalCogs` (Decimal(14,2)), `dueDate` (nullable DATE)
- `voidReason` (nullable), `voidedByUserId` (nullable FK -> User), `voidedAt` (nullable), `exchangeForReturnId` (nullable FK -> SalesReturn)
- `cashierUserId` (FK -> User), `notes`, `createdAt`, `updatedAt`.
- **Constraints & Indexes:** `UNIQUE(storeId, invoiceNumber)`, `INDEX(storeId, status, saleDate DESC)`, `INDEX(storeId, customerId, saleDate DESC)`.

- `SaleItem`: `id`, `saleId` (FK), `productId` (FK), `unitId` (FK), `productNameSnapshot`, `unitSymbolSnapshot`, `unitQty` (Decimal(14,3)), `conversionFactor` (Decimal(14,6)), `baseQty` (Decimal(14,3)), `returnedBaseQty` (Decimal(14,3), default `0`)
- `unitPrice` (Decimal(14,2) per selected sale unit), `mrpSnapshot` (Decimal(14,2)), `discountAmount` (Decimal(14,2)), `taxModeSnapshot` (`INCLUSIVE | EXCLUSIVE`), `gstRate` (Decimal(5,2)), `taxableAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `lineTotal` (Decimal(14,2))
- `wacCostPerBaseUnit` (Decimal(16,6) — frozen at sale time), `cogsTotal` (Decimal(14,2)).

- `SalePayment`: `id`, `saleId` (FK), `paymentMethod` (`CASH | UPI | CARD | BANK_TRANSFER`), `amount` (Decimal(14,2)), `referenceNumber` (nullable), `receivedAt` (TIMESTAMPTZ). *(Note: Credit/Udhaar portion sits in `Sale.creditAmount` + `CustomerLedgerEntry`, cleanly distinguishing collected tenders from receivable!)*

#### `SalesReturn` & `SalesReturnItem`
- `SalesReturn`: `id`, `storeId`, `returnNumber`, `originalSaleId` (FK -> Sale), `customerId` (nullable FK -> Customer), `returnDate`, `taxableAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `totalRefundAmount` (Decimal(14,2)), `totalCogsReversed` (Decimal(14,2)), `refundMode` (`CASH | UPI | REDUCE_UDHAAR | EXCHANGE_CREDIT`), `reason`, `processedByUserId` (FK -> User), `createdAt`.
- `SalesReturnItem`: `id`, `salesReturnId` (FK), `saleItemId` (FK -> SaleItem), `productId` (FK), `batchId` (nullable FK), `baseQty` (Decimal(14,3)), `wacCostPerBaseUnit` (Decimal(16,6)), `cogsReversed` (Decimal(14,2)), `taxableAmount` (Decimal(14,2)), `taxAmount` (Decimal(14,2)), `lineRefundTotal` (Decimal(14,2)).

#### `CustomerPayment` & `CustomerLedgerEntry`
- `CustomerPayment`: `id`, `storeId`, `receiptNumber`, `customerId` (FK), `saleId` (nullable FK for specific invoice link), `amount` (Decimal(14,2)), `paymentMethod` (`CASH | UPI | CARD | BANK_TRANSFER`), `referenceNumber` (nullable), `receivedDate`, `notes`, `status` (`POSTED | REVERSED`), `receivedByUserId` (FK), `createdAt`.
- `CustomerLedgerEntry` *(Append-Only)*: `id`, `storeId`, `customerId` (FK), `entryType` (`OPENING_BALANCE_DEBIT | CREDIT_SALE_DEBIT | PAYMENT_CREDIT | RETURN_CREDIT | VOID_REVERSAL_CREDIT`), `referenceType`, `referenceId`, `debitAmount` (Decimal(14,2)), `creditAmount` (Decimal(14,2)), `balanceAfter` (Decimal(14,2)), `entryDate`, `notes`, `createdAt`.
  - **Index:** `INDEX(storeId, customerId, entryDate DESC, createdAt DESC)`.

---

### 2.6 Expenses, Cashbook & Double-Entry Accounting

#### `ExpenseCategory` & `Expense`
- `ExpenseCategory`: `id`, `storeId`, `code` (`RENT | ELECTRICITY | SALARIES | TRANSPORT | PACKAGING | INTERNET | MAINTENANCE | OTHER`), `name`, `accountId` (FK -> Account), `isSystem`, `isActive`.
- `Expense`: `id`, `storeId`, `expenseNumber`, `categoryId` (FK), `amount` (Decimal(14,2)), `paymentMethod` (`CASH | UPI | BANK_TRANSFER | CARD`), `referenceNumber` (nullable), `payeeName` (nullable), `expenseDate` (TIMESTAMPTZ), `notes` (nullable), `attachmentUrl` (nullable), `status` (`POSTED | VOIDED`), `voidReason` (nullable), `createdByUserId` (FK), `createdAt`.

#### `CashRegisterSession` & `CashbookEntry`
- `CashRegisterSession`: `id`, `storeId`, `businessDate` (DATE), `openedByUserId` (FK), `openedAt`, `openingCash` (Decimal(14,2)), `status` (`OPEN | CLOSED`), `closedByUserId` (nullable FK), `closedAt` (nullable), `expectedClosingCash` (nullable Decimal(14,2)), `countedClosingCash` (nullable Decimal(14,2)), `varianceAmount` (nullable Decimal(14,2)), `closingNotes` (nullable).
  - **Constraint:** Partial unique index ensuring at most ONE `OPEN` session per `storeId` (`UNIQUE(storeId) WHERE status = 'OPEN'`).
- `CashbookEntry` *(Append-Only)*: `id`, `storeId`, `sessionId` (nullable FK -> CashRegisterSession; strictly required when `paymentChannel === 'CASH'`, meaning physical cash inflows/outflows—including cash refunds on past bills—always require an `OPEN` register session, while `UPI/CARD/BANK_TRANSFER` can post anytime), `paymentChannel` (`CASH | UPI | CARD | BANK_TRANSFER`), `direction` (`IN | OUT`), `entryType` (`SALE_RECEIPT | CUSTOMER_PAYMENT | OWNER_CAPITAL | PURCHASE_PAYMENT | EXPENSE | SALE_REFUND | SALE_VOID_REFUND | PURCHASE_REFUND | OWNER_DRAWING | CLOSING_VARIANCE`), `amount` (Decimal(14,2)), `referenceType`, `referenceId`, `entryDate` (TIMESTAMPTZ), `actorUserId` (FK), `notes`, `createdAt`.
  - **Unique Guard:** `UNIQUE(storeId, referenceType, referenceId, entryType, paymentChannel)` prevents duplicate cashbook postings.

#### `Account` (System Chart of Accounts per Store)
- `id` (UUID PK), `storeId` (FK), `code` (`1000..6999`), `name`, `accountType` (`ASSET | LIABILITY | EQUITY | REVENUE | COGS | EXPENSE`), `normalBalance` (`DEBIT | CREDIT`), `isSystem` (Boolean), `isActive`.
- **Standard Seeded Accounts:**
  - `1000` Cash in Hand (`ASSET`, `DEBIT`)
  - `1010` UPI / Bank / Card Clearing (`ASSET`, `DEBIT`)
  - `1200` Accounts Receivable - Customer Udhaar (`ASSET`, `DEBIT`)
  - `1300` Inventory Asset (`ASSET`, `DEBIT`)
  - `1400` GST Input Tax Credit (`ASSET`, `DEBIT`)
  - `2000` Accounts Payable - Suppliers (`LIABILITY`, `CREDIT`)
  - `2100` GST Output Tax Payable (`LIABILITY`, `CREDIT`)
  - `3000` Owner Capital / Opening Equity (`EQUITY`, `CREDIT`)
  - `3100` Owner Drawings (`EQUITY`, `DEBIT`)
  - `4000` Sales Revenue (`REVENUE`, `CREDIT`)
  - `4100` Sales Returns & Allowances (`REVENUE`, `DEBIT` contra-revenue)
  - `5000` Cost of Goods Sold (`COGS`, `DEBIT`)
  - `6100` Inventory Shrinkage & Wastage (`EXPENSE`, `DEBIT`)
  - `6200` Cash Register Over/Short (`EXPENSE`, `DEBIT`)
  - `6300` Store Operating Expenses (`EXPENSE`, `DEBIT` — or sub-accounts `6310..6380` per category)
  - `6400` Invoice Rounding Adjustment (`EXPENSE`, `DEBIT`)

#### `JournalEntry` & `JournalLine` *(Append-Only Double-Entry Ledger)*
- `JournalEntry`: `id` (UUID PK), `storeId` (FK), `entryNumber`, `entryDate` (TIMESTAMPTZ), `sourceType` (`OPENING_STOCK | SALE | SALE_VOID | SALE_RETURN | CUSTOMER_PAYMENT | PURCHASE | PURCHASE_RETURN | SUPPLIER_PAYMENT | EXPENSE | EXPENSE_VOID | STOCK_ADJUSTMENT | STOCK_COUNT | OWNER_TX | CASH_VARIANCE`), `sourceId` (UUID), `entryTag` (VARCHAR(48), e.g., `'MAIN'`), `description`, `actorUserId` (FK), `createdAt`.
  - **Unique Guard:** `UNIQUE(storeId, sourceType, sourceId, entryTag)`.
- `JournalLine`: `id` (UUID PK), `journalEntryId` (FK), `accountId` (FK -> Account), `debitAmount` (Decimal(14,2)), `creditAmount` (Decimal(14,2)), `memo` (nullable).
  - **Invariant:** Enforced in `AccountingService`: `SUM(debitAmount) == SUM(creditAmount)` and for every line `(debitAmount > 0 AND creditAmount == 0) OR (creditAmount > 0 AND debitAmount == 0)`.

---

### 2.7 Audit History & Data Retention

#### `AuditLog` *(Append-Only)*
- `id` (UUID PK), `storeId` (FK), `actorUserId` (FK), `action` (`PRICE_CHANGED | TAX_CHANGED | UNIT_CHANGED | STOCK_ADJUSTED | STOCK_COUNT_APPROVED | SALE_VOIDED | SALE_RETURNED | CREDIT_LIMIT_CHANGED | CREDIT_OVERRIDE | EXPENSE_VOIDED | CLOSING_VARIANCE | STAFF_CHANGED | STORE_SETTINGS_CHANGED`), `entityType`, `entityId`, `beforeJson` (JSONB nullable), `afterJson` (JSONB nullable), `reason` (nullable text), `ipAddress` (nullable), `createdAt` (TIMESTAMPTZ).
- **Index:** `INDEX(storeId, createdAt DESC)`, `INDEX(storeId, entityType, entityId)`.

#### Data Retention Policy
- Financial, inventory, customer/supplier ledgers, and audit logs are retained indefinitely (minimum 8 years aligned with Indian GST/Income Tax record-keeping practice).
- Expired `Session` and `IdempotencyRecord` rows older than 30 days may be safely pruned by a scheduled maintenance command.

---

## 3. Consistency & Reconciliation Invariants

KiranaOS exposes an internal integrity check (`AccountingService.verifyIntegrity(storeId)`) verified continuously in automated tests and viewable under Store Health:
1. **Trial Balance Invariant:** `SUM(JournalLine.debitAmount) == SUM(JournalLine.creditAmount)` globally and per `JournalEntry`.
2. **Inventory Quantity Invariant:** For every product, `InventoryBalance.onHandQty == SUM(StockMovement.quantityDelta)`.
3. **Batch Consistency Invariant:** For batch-tracked products, `SUM(InventoryBatch.remainingQty) == InventoryBalance.onHandQty`.
4. **Inventory Valuation Invariant:** `SUM(InventoryBalance.inventoryAssetValue) == Balance(Account 1300)`.
5. **Customer AR Invariant:** `SUM(Customer.currentBalance) == SUM(CustomerLedgerEntry.debit - credit) == Balance(Account 1200)`.
6. **Supplier AP Invariant:** `SUM(Supplier.currentPayableBalance) == SUM(SupplierLedgerEntry.credit - debit) == Balance(Account 2000)`.
7. **Cash Drawer Invariant:** `OpeningCash + SUM(CashbookEntry[CASH].IN) - SUM(CashbookEntry[CASH].OUT) == Balance(Account 1000)`.
