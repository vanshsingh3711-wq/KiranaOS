# API Specification: KiranaOS

**Base Path:** `/api/v1`  
**Content-Type:** `application/json` (except CSV exports: `text/csv; charset=utf-8`)  
**Authentication:** HTTP-only signed/DB-backed session cookie (`kirana_session`)  
**Validation:** Strict Zod schemas on every request body, query string, and path parameter.

---

## 1. Standard Conventions

### 1.1 Response Envelopes
**Success:**
```json
{
  "ok": true,
  "data": { ... },
  "meta": {
    "page": 1,
    "pageSize": 25,
    "total": 142,
    "totalPages": 6
  }
}
```
**Error:**
```json
{
  "ok": false,
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Insufficient stock for Amul Gold Milk 500ml",
    "details": {
      "productId": "uuid",
      "requestedBaseQty": "10.000",
      "availableBaseQty": "4.000"
    },
    "requestId": "req_01J..."
  }
}
```

### 1.2 Standard HTTP Status Codes & Error Codes
- `400 VALIDATION_ERROR`: Invalid Zod payload/query parameters.
- `401 UNAUTHENTICATED`: Missing, expired, or revoked session.
- `403 FORBIDDEN`: Role lacks required permission.
- `404 NOT_FOUND`: Resource missing or outside user's `storeId`.
- `409 CONFLICT`: Duplicate SKU/barcode/username, `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`, `CONCURRENT_MODIFICATION`, or `REGISTER_ALREADY_OPEN`.
- `422 UNPROCESSABLE_ENTITY`: Business rule violation (`INSUFFICIENT_STOCK`, `CREDIT_LIMIT_EXCEEDED`, `RETURN_QTY_EXCEEDED`, `UNIT_LOCKED`, `DAY_REGISTER_CLOSED`, `NEGATIVE_BALANCE_NOT_ALLOWED`).
- `429 RATE_LIMITED`: Login attempts exceeded.

### 1.3 Idempotency Contract
All financial and inventory mutation endpoints marked **`Idempotent: Yes`** require header:
`Idempotency-Key: <client-generated-uuid-v4>`
- First request executes inside DB transaction and stores `{ requestHash, statusCode, responseJson }`.
- Exact retry with identical `Idempotency-Key` + identical JSON payload returns cached response with `X-Idempotent-Replay: true` without re-executing business logic.
- Reusing a key with a modified payload returns `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`.

### 1.4 Pagination & Filtering Conventions
List endpoints accept:
- `?page=1&pageSize=25` (max `pageSize=100`)
- `?search=<query>` (trimmed, sanitized string)
- `?from=YYYY-MM-DD&to=YYYY-MM-DD` (interpreted in store's timezone `Asia/Kolkata` and converted to inclusive UTC bounds)
- `?sortBy=<allowedColumn>&sortOrder=asc|desc` (whitelisted columns only)

---

## 2. Health, Auth & Store Endpoints

| Method | Path | Auth / Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/health` | Public | No | Check app liveness + PostgreSQL connectivity (`SELECT 1`). |
| `GET` | `/api/v1/bootstrap/status` | Public | No | Returns `{ needsInitialSetup: boolean, appName }` (true only when user count = 0). |
| `POST` | `/api/v1/bootstrap/owner` | Public (only if 0 users) | Yes | Creates initial `Business`, `Store`, seeded COA/ExpenseCategories/Units, and `OWNER` user; logs in. |
| `POST` | `/api/v1/auth/login` | Public (rate-limited) | No | Validates `{ username, password }`, creates DB `Session` + `LoginHistory`, sets cookie. |
| `POST` | `/api/v1/auth/logout` | Authenticated | No | Revokes current DB `Session` and clears cookie. |
| `GET` | `/api/v1/auth/me` | Authenticated | No | Returns current user, role, permissions list, preferred locale, and active store profile summary. |
| `PATCH` | `/api/v1/auth/preferences` | Authenticated | No | Updates user's `preferredLocale` (`en | hi | mr`) or changes own password. |
| `GET` | `/api/v1/store` | Authenticated | No | Fetches store profile, GST registration mode, and operational settings. |
| `PATCH` | `/api/v1/store` | `store:settings` | No | Updates store details, GSTIN, registration type, `allowNegativeStock`, `expiryAlertDays`; logs `AuditLog`. |

---

## 3. Products, Categories & Units Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/categories` | `product:read` | No | List categories & subcategories (`?includeInactive=false`). |
| `POST` | `/api/v1/categories` | `product:write` | No | Create category/subcategory. |
| `PATCH` | `/api/v1/categories/:id` | `product:write` | No | Rename or activate/deactivate category. |
| `GET` | `/api/v1/units` | `product:read` | No | List store & system `UnitOfMeasure` options. |
| `GET` | `/api/v1/products` | `product:read` | No | Paginated product search (`?search=&categoryId=&lowStockOnly=&isActive=`). Omits cost fields if caller lacks `product:view_cost`. |
| `GET` | `/api/v1/products/lookup` | `product:read` | No | Fast exact barcode/SKU or top-15 prefix lookup optimized for POS scanner/keyboard. |
| `POST` | `/api/v1/products` | `product:write` | Yes | Create product + `ProductUnit` conversions + zero `InventoryBalance`. |
| `GET` | `/api/v1/products/:id` | `product:read` | No | Full product detail including unit conversions, stock balance, batches (cost hidden if lacking `product:view_cost`). |
| `PATCH` | `/api/v1/products/:id` | `product:write` | No | Update product metadata, pricing, GST, or unit conversions (blocks `baseUnitId` edit if movements exist; writes `AuditLog` on price/tax/unit edits). |

**Sample `POST /api/v1/products` Request:**
```json
{
  "name": "Toor Dal (Loose)",
  "brand": "Generic",
  "categoryId": "uuid",
  "sku": "DAL-TOOR-01",
  "barcode": null,
  "hsnCode": "0713",
  "baseUnitId": "unit_gram_uuid",
  "defaultPurchaseUnitId": "unit_kg_uuid",
  "purchaseToBaseFactor": "1000.000000",
  "defaultSaleUnitId": "unit_kg_uuid",
  "saleToBaseFactor": "1000.000000",
  "purchasePrice": "128.00",
  "mrp": "160.00",
  "sellingPrice": "148.00",
  "taxMode": "INCLUSIVE",
  "gstRate": "0.00",
  "minStockLevel": "5000.000",
  "trackBatches": false,
  "trackExpiry": false,
  "alternateUnits": [
    {
      "unitId": "unit_500g_uuid",
      "factorToBase": "500.000000",
      "unitSellingPrice": "75.00"
    }
  ]
}
```

---

## 4. Inventory Engine Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/inventory/balances` | `product:read` | No | Current on-hand stock, min stock status, batches summary, and valuation (valuation hidden if lacking `product:view_cost`). |
| `GET` | `/api/v1/inventory/movements` | `product:read` | No | Paginated immutable `StockMovement` ledger (`?productId=&movementType=&from=&to=`). |
| `GET` | `/api/v1/inventory/batches` | `product:read` | No | Active batches (`?expiringWithinDays=30&expiredOnly=true&productId=`). |
| `POST` | `/api/v1/inventory/opening-stock` | `inventory:adjust` | Yes | Record opening stock & unit cost (`OPENING_STOCK` movement + `DR 1300 / CR 3000`). |
| `POST` | `/api/v1/inventory/adjustments` | `inventory:adjust` | Yes | Record `DAMAGE_WRITE_OFF`, `EXPIRY_WRITE_OFF`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT` with mandatory reason & optional `batchId`. |
| `GET` | `/api/v1/inventory/stock-counts` | `product:read` | No | List physical stock count sessions. |
| `POST` | `/api/v1/inventory/stock-counts` | `inventory:adjust` | Yes | Create new `StockCountSession` snapshotting products (`FULL` or `CATEGORY`). |
| `PATCH` | `/api/v1/inventory/stock-counts/:id/items` | `inventory:adjust` | No | Save physical counted quantities on draft/in-progress session. |
| `POST` | `/api/v1/inventory/stock-counts/:id/approve` | `inventory:approve_count` | Yes | Approve count session, compute delta vs live stock, post `STOCK_COUNT_GAIN/LOSS` + GL + `AuditLog`. |

---

## 5. Suppliers & Purchases Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/suppliers` | `supplier:read_write` | No | List suppliers with current payable balances. |
| `POST` | `/api/v1/suppliers` | `supplier:read_write` | Yes | Create supplier profile (with optional Day-1 opening payable balance posting `DR 3000 / CR 2000`). |
| `GET` | `/api/v1/suppliers/:id` | `supplier:read_write` | No | Supplier detail + overdue summary. |
| `PATCH` | `/api/v1/suppliers/:id` | `supplier:read_write` | No | Update supplier profile. |
| `GET` | `/api/v1/suppliers/:id/ledger` | `supplier:read_write` | No | Paginated `SupplierLedgerEntry` history (`?from=&to=`). |
| `POST` | `/api/v1/suppliers/:id/payments` | `supplier:pay` | Yes | Record partial/full payment to supplier (`CASH | UPI | BANK_TRANSFER | CHEQUE`). |
| `GET` / `POST` | `/api/v1/purchase-orders` | `purchase:write` | Yes (POST) | List or create Purchase Orders (`DRAFT` / `ORDERED`). |
| `PATCH` | `/api/v1/purchase-orders/:id/status` | `purchase:write` | No | Transition PO status (`ORDERED`, `CANCELLED`). |
| `GET` | `/api/v1/purchases` | `purchase:write` | No | List purchase invoices (`?supplierId=&status=&from=&to=`). |
| `POST` | `/api/v1/purchases` | `purchase:write` | Yes | Record Purchase Receipt: updates `PURCHASE_IN` stock, Moving WAC, `InventoryBatch`, `SupplierLedger`, Cashbook (if paid), and GL. |
| `GET` | `/api/v1/purchases/:id` | `purchase:write` | No | Purchase invoice details + returned quantities. |
| `POST` | `/api/v1/purchase-returns` | `purchase:write` | Yes | Record Purchase Return (`PURCHASE_RETURN` movement + Supplier debit + GL reversal). |

---

## 6. POS, Sales, Returns & Customers Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/sales` | `pos:sell` | No | List sales (`?status=&customerId=&cashierUserId=&paymentMethod=&from=&to=&search=`). |
| `POST` | `/api/v1/sales` | `pos:sell` | Yes | Create `HELD` or `COMPLETED` sale. If `COMPLETED`: locks inventory, deducts stock, snapshots WAC, verifies customer credit limit, posts Cashbook & GL. |
| `GET` | `/api/v1/sales/:id` | `pos:sell` | No | Full sale receipt payload, line items, split payments, and return history. |
| `POST` | `/api/v1/sales/:id/complete` | `pos:sell` | Yes | Resume & finalize a `HELD` bill (re-validates live stock & prices). |
| `DELETE` | `/api/v1/sales/:id/hold` | `pos:sell` | No | Discard a `HELD` bill only (rejected with `422` if `status !== 'HELD'`). |
| `POST` | `/api/v1/sales/:id/void` | `pos:void_sale` | Yes | Cancel a `COMPLETED` bill via compensating reversals + mandatory reason + `AuditLog`. |
| `POST` | `/api/v1/sales-returns` | `pos:sales_return` | Yes | Process partial/full return (and optional linked exchange) against a completed sale. |
| `GET` | `/api/v1/customers` | `customer:read_write` | No | Search customers (`?search=&overdueOnly=&hasBalance=`). |
| `POST` | `/api/v1/customers` | `customer:read_write` | Yes | Create customer profile (with optional Day-1 opening Udhaar balance posting `DR 1200 / CR 3000`). |
| `GET` / `PATCH` | `/api/v1/customers/:id` | `customer:read_write` | No | View/update customer profile (`creditLimit` edits logged in `AuditLog`). |
| `GET` | `/api/v1/customers/:id/ledger` | `customer:read_write` | No | Paginated `CustomerLedgerEntry` statement (`?from=&to=`) + overdue age summary. |
| `POST` | `/api/v1/customers/:id/payments` | `customer:read_write` | Yes | Record partial/full Udhaar repayment (`CREDIT` to Customer Ledger, Cashbook inflow, `DR Cash/Bank CR AR`). |

**Sample `POST /api/v1/sales` (Split Payment + Udhaar) Request:**
```json
{
  "action": "COMPLETE",
  "customerId": "cust_uuid",
  "overrideCreditLimit": false,
  "billDiscountAmount": "10.00",
  "items": [
    {
      "productId": "prod_1_uuid",
      "unitId": "unit_pkt_uuid",
      "unitQty": "2.000",
      "lineDiscountAmount": "0.00"
    }
  ],
  "payments": [
    { "paymentMethod": "CASH", "amount": "200.00" },
    { "paymentMethod": "UPI", "amount": "150.00", "referenceNumber": "UTR41928371" }
  ],
  "creditAmount": "100.00"
}
```

---

## 7. Expenses, Cashbook, Finance & Closing Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/expense-categories` | `expense:write` or `finance:view_pnl` | No | List expense categories. |
| `POST` | `/api/v1/expense-categories` | `store:settings` | No | Add custom expense category. |
| `GET` | `/api/v1/expenses` | `expense:write` or `finance:view_pnl` | No | List expenses (`?categoryId=&paymentMethod=&from=&to=`). |
| `POST` | `/api/v1/expenses` | `expense:write` | Yes | Record expense + Cashbook outflow + GL Expense entry. |
| `POST` | `/api/v1/expenses/:id/void` | `expense:write` | Yes | Reverse erroneous expense (`VOIDED` + reversal GL/Cashbook + `AuditLog`). |
| `POST` | `/api/v1/cashbook/owner-transactions` | `cashbook:owner_equity` | Yes | Record `OWNER_DRAWING` or `OWNER_CAPITAL` (never hits operating expenses). |
| `GET` | `/api/v1/cash-register/current` | `pos:sell` | No | Get current `OPEN` cash register session + live expected cash drawer total. |
| `POST` | `/api/v1/cash-register/open` | `pos:sell` | Yes | Open daily `CashRegisterSession` with opening cash amount. |
| `POST` | `/api/v1/cash-register/close` | `cashbook:close_day` | Yes | Count physical drawer cash, record `Cash Over/Short` if non-zero, lock session. |
| `GET` | `/api/v1/cashbook` | `finance:view_pnl` or `cashbook:close_day` | No | Filterable cashbook & digital payment ledger (`?channel=&from=&to=`). |
| `GET` | `/api/v1/finance/reconciliation` | `finance:view_pnl` | No | Runs real-time GL vs Sub-ledger integrity checks (Trial Balance, Cash, AR, AP, Inventory). |

---

## 8. Dashboard, Reports, Staff & Audit Endpoints

| Method | Path | Permission | Idempotent | Purpose |
| :--- | :--- | :--- | :---: | :--- |
| `GET` | `/api/v1/dashboard` | Authenticated (role-scoped sections) | No | Returns KPIs, attention alerts, recent transactions, and chart series for `?from=&to=`. |
| `GET` | `/api/v1/reports/:reportType` | Report-specific RBAC (see below) | No | Supports `sales` (`pos:sell`), `purchases` (`purchase:write`), `pnl` & `product-profitability` (`finance:view_pnl`), `expenses` (`expense:write` or `finance:view_pnl`), `inventory-valuation`, `stock-movements`, `stock-ageing`, `stock-adjustments`, `expiry-low-stock` (`product:read`, cost fields hidden without `product:view_cost`), `customer-ledgers` (`customer:read_write`), `supplier-ledgers` (`supplier:read_write`), `cashbook` (`finance:view_pnl` or `cashbook:close_day`). |
| `GET` | `/api/v1/reports/:reportType/export` | Same as report | No | Streams UTF-8 BOM CSV attachment with applied filters. |
| `GET` / `POST` | `/api/v1/staff` | `staff:manage` | No | List or create staff users. |
| `PATCH` | `/api/v1/staff/:id` | `staff:manage` | No | Update role, active status, discount limit, or reset password (revokes active sessions if disabled). |
| `GET` | `/api/v1/staff/activity` | `staff:manage` or `audit:view` | No | Cashier-wise sales counts/totals and `LoginHistory`. |
| `GET` | `/api/v1/audit-logs` | `audit:view` | No | Filterable immutable `AuditLog` feed (`?entityType=&action=&actorUserId=&from=&to=`). |
