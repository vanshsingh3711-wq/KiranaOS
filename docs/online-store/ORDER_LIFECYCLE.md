# KiranaOS Online Store — Order Lifecycle & Inventory Reservation Specification

## 1. End-to-End Order State Machine

Every `OnlineOrder` maintains two **independent** state machines:
1. **`orderStatus` (`OnlineOrderStatus`):** `PENDING` -> `ACCEPTED` -> `PREPARING` -> (`READY_FOR_PICKUP` | `DISPATCHED`) -> `DELIVERED` (or terminal `REJECTED` / `CANCELLED`).
2. **`paymentStatus` (`OnlinePaymentStatus`):** `UNPAID`, `PENDING`, `PAID`, `FAILED`, `REFUND_PENDING`, `PARTIALLY_REFUNDED`, `REFUNDED`.

```mermaid
stateDiagram-v2
  [*] --> PENDING: "Customer Checkout (Reserve Stock)"
  PENDING --> ACCEPTED: "Merchant Accepts"
  PENDING --> REJECTED: "Merchant Rejects (Release Stock)"
  PENDING --> CANCELLED: "Customer Cancels or Reservation Expires (Release Stock)"

  ACCEPTED --> PREPARING: "Start Packing"
  ACCEPTED --> CANCELLED: "Cancel Before Dispatch (Release Stock)"

  PREPARING --> READY_FOR_PICKUP: "Pickup Order Packed"
  PREPARING --> DISPATCHED: "Delivery Handed to Rider"
  PREPARING --> CANCELLED: "Cancel During Prep (Release Stock)"

  READY_FOR_PICKUP --> DELIVERED: "Customer Picked Up (Finalize Sale once)"
  DISPATCHED --> DELIVERED: "Delivered (Finalize Sale once)"

  READY_FOR_PICKUP --> CANCELLED: "No-Show / Cancel (Release Stock)"
```

---

## 2. Inventory Reservation & Single-Deduction Flow

To prevent overselling between counter POS and online shoppers—while strictly obeying **"never deduct inventory twice"**—checkout reserves stock in `InventoryBalance.reservedQty`, and fulfillment converts the reservation into a single `Sale` inside one PostgreSQL transaction:

```mermaid
flowchart LR
  Checkout["1. Online Checkout"] --> LockBal["Lock InventoryBalance FOR UPDATE (productId ASC)"]
  LockBal --> AvailCheck{"onHandQty - reservedQty >= reqBaseQty?"}
  AvailCheck -->|No| Reject409["Return 409 INSUFFICIENT_STOCK"]
  AvailCheck -->|Yes| Reserve["reservedQty += reqBaseQty; Insert InventoryReservation (ACTIVE, expiresAt)"]
  Reserve --> OrderPending["Create OnlineOrder (PENDING, UNPAID)"]

  OrderPending --> Outcome{"Order Outcome?"}
  Outcome -->|Rejected / Cancelled / Expired| Release["Status = RELEASED/EXPIRED; reservedQty -= reqBaseQty (onHand unchanged)"]
  Outcome -->|Fulfilled Delivered/Picked Up| FulfillTx["Single Atomic Tx: Mark CONSUMED, reservedQty -= reqBaseQty, Call createSale() -> SALE_OUT deducts onHandQty ONCE + GL"]
```

### Critical Rules
1. **POS Counter Interaction:** When `Store.allowNegativeStock === false`, `deductStock()` in `src/modules/inventory/inventory.service.ts` checks `(onHandQty - reservedQty) >= qtyBase` so counter cashiers do not sell stock already promised to an active online order (with Owner/Manager override documented via `AuditLog` if physically taking from shelf).
2. **Reservation Expiry:** Pending orders not accepted within `TenantSettings.reservationTtlMinutes` (default `30` min) are marked `CANCELLED` (`reason = RESERVATION_EXPIRED`) and their `InventoryReservation` released back to `availableQty`.
3. **Never Deduct Twice:** Fulfilling the order decrements `reservedQty` AND invokes `createSale()` (which performs the sole `SALE_OUT` `StockMovement`, FEFO batch deduction, Moving WAC COGS, GST output separation, Cashbook entry, and GL `JournalEntry`) in the exact same transaction, linking `OnlineOrder.saleId = sale.id`.

---

## 3. Loose-Weight & Substitution Reconciliation

When a customer orders `1 kg` Toor Dal (`1000 g`), physical weighing during `PREPARING` may yield `1040 g` or `980 g`, or an item may be out of stock and require a merchant-suggested substitute:

1. **Merchant Records Actual Weight / Substitution (`PREPARING`):**
   - If the adjusted line total is **less than or equal to** the original line total (e.g., `980 g` = ₹137.20 vs ₹140.00): adjustment is applied automatically with clear itemized breakdown; reservation adjusts down if needed.
   - If the adjusted line total **increases** (e.g., `1040 g` = ₹145.60 vs ₹140.00, or costlier substitute): order enters `requiresCustomerApproval = true` (cannot transition to `READY_FOR_PICKUP` / `DISPATCHED` without customer approval or reverting to original max qty!).
   - Customer sees pending approval banner in `/store/[slug]/orders/[orderId]` (and receives WhatsApp notification if enabled) to **Approve Adjusted Price** or **Keep Original / Cancel Item**.

---

## 4. Cancellation & Refund Workflow

- **Customer Cancellation:** Allowed freely while `PENDING` (releases reservation immediately) or `ACCEPTED` before `DISPATCHED`/`DELIVERED`.
- **Merchant Rejection / Cancellation:** Requires reason (`OUT_OF_STOCK`, `UNSERVICEABLE_AREA`, `SHOP_CLOSED`, `CUSTOMER_REQUEST`, `OTHER`), recorded in `OnlineOrderEvent` & `AuditLog`.
- **Refund Handling:**
  - For `UNPAID` (COD / Pay-at-Store cancelled prior to collection): `paymentStatus` remains `UNPAID` (zero cash/GL refund needed).
  - For `PAID` orders:
    - If cancelled **after** `Sale` creation (`saleId != null`): triggers existing `createSalesReturn()` / `voidCompletedSale()` + marks `paymentStatus = REFUND_PENDING` -> `REFUNDED` once refund cash/UPI/gateway payout settles.
    - If cancelled **before** `Sale` creation (pre-paid online/UPI): creates reversal/refund payout record transitioning `PAID` -> `REFUND_PENDING` -> `REFUNDED` with full audit trail.
